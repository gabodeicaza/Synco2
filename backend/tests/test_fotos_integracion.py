"""Prueba de integración: la app real (server.py) contra una Mongo simulada en memoria.

Cubre el ciclo completo de las fotos: crear reporte -> fotos fuera del documento ->
leer por los endpoints (detalle, feed, hub, ZIP, Word de una foto) -> reporte "viejo" con
fotos incrustadas -> migración -> mismas respuestas. No necesita servidor ni Mongo real.
"""
import base64
import io
import os
import sys
import zipfile
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("mongomock_motor")

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

os.environ.update({
    "MONGO_URL": "mongodb://localhost:27017", "DB_NAME": "test_fotos", "JWT_SECRET": "x" * 64,
    "JWT_ALGORITHM": "HS256", "JWT_EXPIRE_MINUTES": "600", "BOOTSTRAP_SECRET": "b" * 32,
})


def _jpeg_b64(color, size=(640, 480)) -> str:
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", size, color).save(buf, "JPEG", quality=80)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


@pytest.fixture(scope="module")
def app_env():
    import motor.motor_asyncio as motor_mod
    from mongomock_motor import AsyncMongoMockClient
    motor_mod.AsyncIOMotorClient = AsyncMongoMockClient
    # server.py crea carpetas de uploads bajo /app al importarse: no las creamos en la PC de pruebas.
    orig_mkdir = Path.mkdir
    Path.mkdir = lambda self, *a, **k: None
    try:
        import server
    finally:
        Path.mkdir = orig_mkdir
    from starlette.testclient import TestClient
    with TestClient(server.app) as client:
        yield server, client


@pytest.fixture(scope="module")
def datos(app_env):
    server, client = app_env
    import asyncio
    db = server.db

    async def sembrar():
        await db.projects.insert_one({"id": "p1", "name": "Proyecto Prueba", "archived": False})
        await db.users.insert_one({
            "id": "u1", "email": "c@x.mx", "name": "Coord", "role": server.ROLE_COORD, "project_ids": ["p1"],
            "password": server.hash_pw("pw"),
        })
        await db.location_nodes.insert_many([
            {"id": "est", "project_id": "p1", "name": "Estacion C40", "depth": 1, "parent_id": None,
             "is_leaf": False, "path": ["est"], "order": 0, "measurement_type": "eje"},
            {"id": "poste", "project_id": "p1", "name": "Poste 1", "depth": 2, "parent_id": "est",
             "is_leaf": True, "path": ["est", "poste"], "order": 0, "measurement_type": "eje"},
        ])

    asyncio.run(sembrar())
    token = server.make_token("u1")
    return {"h": {"Authorization": f"Bearer {token}"}, "server": server, "client": client}


def _crear(datos, fotos):
    body = {"project_id": "p1", "node_id": "poste", "measurement_value": {"eje": "A"},
            "images": fotos, "photo_captions": [f"foto {i + 1}" for i in range(len(fotos))],
            "actividades": "Colado", "observaciones": "obs"}
    r = datos["client"].post("/api/reports", json=body, headers=datos["h"])
    assert r.status_code == 200, r.text
    return r.json()


def test_reporte_nuevo_guarda_fotos_fuera_y_responde_igual(datos):
    import asyncio
    fotos = [_jpeg_b64((200, 30, 30)), _jpeg_b64((30, 30, 200))]
    creado = _crear(datos, fotos)
    assert len(creado["images"]) == 2                       # el contrato de la respuesta no cambia

    server = datos["server"]

    async def ver():
        doc = await server.db.reports.find_one({"id": creado["id"]})
        n_fuera = await server.db[server.fotos_store.COLECCION].count_documents({"report_id": creado["id"]})
        return doc, n_fuera

    doc, n_fuera = asyncio.run(ver())
    assert "images" not in doc and doc["n_images"] == 2     # el reporte quedó liviano
    assert n_fuera == 2

    det = datos["client"].get(f"/api/reports/{creado['id']}", headers=datos["h"]).json()
    assert len(det["images"]) == 2 and det["images"][0] == creado["images"][0]


def test_feed_listado_hub_zip_y_word_de_una_foto(datos):
    c, h = datos["client"], datos["h"]
    creado = _crear(datos, [_jpeg_b64((10, 200, 10)), _jpeg_b64((200, 200, 10)), _jpeg_b64((10, 200, 200))])
    rid = creado["id"]

    lista = c.get("/api/projects/p1/reports", headers=h).json()
    item = next(x for x in lista if x["id"] == rid)
    assert "images" not in item and item["images_count"] == 3

    hoy = creado["created_at"][:10]
    hub = c.get(f"/api/projects/p1/imagenes?desde={hoy}&hasta={hoy}", headers=h)
    assert hub.status_code == 200, hub.text
    mios = [x for x in hub.json()["items"] if x["report_id"] == rid]
    assert len(mios) == 3 and all(x["thumb"] for x in mios)

    ub = c.get(f"/api/projects/p1/imagenes/ubicaciones?desde={hoy}&hasta={hoy}", headers=h).json()
    assert any(u["id"] == "est" and u["n_fotos"] >= 3 for u in ub["items"])

    grande = c.get(f"/api/projects/p1/imagenes/{rid}/1", headers=h)
    assert grande.status_code == 200 and grande.json()["image"] == creado["images"][1]
    assert c.get(f"/api/projects/p1/imagenes/{rid}/9", headers=h).status_code == 404

    z = c.get(f"/api/projects/p1/imagenes/zip?desde={hoy}&hasta={hoy}&ubicacion=est", headers=h)
    assert z.status_code == 200
    assert len(zipfile.ZipFile(io.BytesIO(z.content)).namelist()) >= 3

    w = c.get(f"/api/reports/{rid}/photo/2/export.docx", headers=h)
    assert w.status_code == 200 and w.content[:2] == b"PK"


def test_reporte_viejo_incrustado_se_lee_igual_y_la_migracion_no_cambia_nada(datos):
    import asyncio
    import migrar_fotos as mg
    server, c, h = datos["server"], datos["client"], datos["h"]
    fotos = [_jpeg_b64((90, 90, 90)), _jpeg_b64((120, 10, 90))]

    async def sembrar_viejo():
        from datetime import datetime, timezone
        await server.db.reports.insert_one({
            "id": "viejo1", "project_id": "p1", "node_id": "poste", "node_path_names": ["Linea", "Estacion C40", "Poste 1"],
            "node_path_ids": ["est", "poste"], "images": fotos, "photo_captions": ["a", "b"], "captured_by": "u1",
            "captured_by_name": "Coord", "created_at": datetime.now(timezone.utc), "measurement_type": "eje",
            "measurement_value": {"eje": "A"}, "severidad": ["informativo"],
        })

    asyncio.run(sembrar_viejo())
    antes = c.get("/api/reports/viejo1", headers=h).json()
    assert antes["images"] == fotos

    # La misma base en memoria, en su versión síncrona (la que usa el script de migración).
    sdb = server.db.delegate
    r = mg.copiar(sdb, log=lambda *_: None)
    assert r["reportes_copiados"] >= 1
    assert mg.verificar(sdb, log=lambda *_: None)["con_diferencias"] == 0

    despues = c.get("/api/reports/viejo1", headers=h).json()
    assert despues["images"] == fotos                      # con incrustadas + copia: igual

    f = mg.finalizar(sdb, log=lambda *_: None)
    assert f["reportes_finalizados"] >= 1
    final = c.get("/api/reports/viejo1", headers=h).json()
    assert final["images"] == fotos                        # ya sin incrustadas: sale de report_photos
    doc = asyncio.run(server.db.reports.find_one({"id": "viejo1"}))
    assert "images" not in doc


def test_borrar_reporte_borra_sus_fotos(datos):
    import asyncio
    server, c, h = datos["server"], datos["client"], datos["h"]
    creado = _crear(datos, [_jpeg_b64((1, 2, 3))])
    assert c.delete(f"/api/reports/{creado['id']}", headers=h).status_code == 200
    n = asyncio.run(server.db[server.fotos_store.COLECCION].count_documents({"report_id": creado["id"]}))
    assert n == 0


def test_feed_trae_miniatura_y_conteo_sin_cargar_las_fotos(datos):
    import asyncio
    server, c, h = datos["server"], datos["client"], datos["h"]
    creado = _crear(datos, [_jpeg_b64((5, 50, 150)), _jpeg_b64((150, 50, 5))])
    rid = creado["id"]

    def item():
        feed = c.get("/api/projects/p1/reports/feed?range=today&limit=100", headers=h)
        assert feed.status_code == 200, feed.text
        data = feed.json()
        lista = data.get("items") or data.get("reports") or data.get("feed") or []
        return next(x for x in lista if x["id"] == rid)

    it = item()
    assert it["images_count"] == 2 and it["thumbnail_base64"]

    # Reporte con fotos fuera del documento y SIN miniatura guardada: el feed la reconstruye.
    asyncio.run(server.db.reports.update_one({"id": rid}, {"$unset": {"thumbnail_base64": ""}}))
    it2 = item()
    assert it2["images_count"] == 2 and it2["thumbnail_base64"]
