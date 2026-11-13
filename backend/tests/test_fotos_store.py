"""Pruebas de fotos_store y migrar_fotos con bases simuladas en memoria (sin servidor)."""
import asyncio
import os
import sys

import mongomock
import pytest
from mongomock_motor import AsyncMongoMockClient

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import migrar_fotos as mg  # noqa: E402
from typing import Dict, Iterable, List, Optional  # noqa: E402


def _cargar_fotos_store():
    """Extrae la clase `fotos_store` de server.py (que no se puede importar sin Mongo)."""
    src = open(os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "server.py"), encoding="utf-8").read()
    ini = src.index("# <<FOTOS_STORE")
    fin = src.index("# FOTOS_STORE>>")
    g = {"Dict": Dict, "Iterable": Iterable, "List": List, "Optional": Optional}
    exec(compile(src[ini:fin], "fotos_store(server.py)", "exec"), g)
    return g["fotos_store"]


fs = _cargar_fotos_store()


def run(c):
    return asyncio.run(c)


def _db_async():
    return AsyncMongoMockClient()["t"]


# ---------------------------------------------------------------- fotos_store
def test_guardar_y_cargar_en_orden():
    async def go():
        db = _db_async()
        assert await fs.guardar(db, "r1", ["A", "B", "C"]) == 3
        assert await fs.cargar(db, "r1") == ["A", "B", "C"]
        assert await fs.cargar(db, "r1", 1, 2) == ["B"]
        assert await fs.cargar(db, "otro") == []
    run(go())


def test_guardar_reemplaza_y_quita_sobrantes():
    async def go():
        db = _db_async()
        await fs.guardar(db, "r1", ["A", "B", "C"])
        assert await fs.guardar(db, "r1", ["X"]) == 1
        assert await fs.cargar(db, "r1") == ["X"]
        assert await fs.guardar(db, "r1", []) == 0
        assert await fs.cargar(db, "r1") == []
    run(go())


def test_hidratar_respeta_incrustadas_y_rellena_las_demas():
    async def go():
        db = _db_async()
        await fs.guardar(db, "nuevo", ["N1", "N2"])
        await fs.guardar(db, "viejo_migrado", ["V1"])
        docs = [
            {"id": "nuevo", "n_images": 2},                                   # fuera de Mongo
            {"id": "viejo_sin_migrar", "images": ["I1", "I2"]},               # incrustadas
            {"id": "viejo_migrado", "images": ["V1"], "n_images": 1},         # ambas: gana la incrustada
            {"id": "sin_fotos"},
        ]
        await fs.hidratar(db, docs)
        assert docs[0]["images"] == ["N1", "N2"]
        assert docs[1]["images"] == ["I1", "I2"]
        assert docs[2]["images"] == ["V1"]
        assert "images" not in docs[3]
    run(go())


def test_hidratar_descarta_sobrantes_mas_alla_de_n_images():
    async def go():
        db = _db_async()
        await fs.guardar(db, "r", ["A", "B", "C"])
        d = {"id": "r", "n_images": 2}
        await fs.hidratar(db, [d])
        assert d["images"] == ["A", "B"]
    run(go())


def test_de_reportes_mezcla_incrustadas_y_fuera():
    async def go():
        db = _db_async()
        await db.reports.insert_many([
            {"id": "fuera", "n_images": 2},
            {"id": "inc", "images": ["I1", "I2", "I3"]},
            {"id": "ambas", "images": ["M1"], "n_images": 1},
        ])
        await fs.guardar(db, "fuera", ["F1", "F2"])
        r = await fs.de_reportes(db, ["fuera", "inc", "ambas", "no_existe"])
        assert r == {"fuera": ["F1", "F2"], "inc": ["I1", "I2", "I3"], "ambas": ["M1"]}
        r2 = await fs.de_reportes(db, ["fuera", "inc"], 1)
        assert r2 == {"fuera": ["F1"], "inc": ["I1"]}
        assert await fs.de_reportes(db, []) == {}
    run(go())


def test_cantidad():
    assert fs.cantidad({"n_images": 3}) == 3
    assert fs.cantidad({"images": ["a", "b"]}) == 2
    assert fs.cantidad({}) == 0


# ---------------------------------------------------------------- migracion
def _db_sync():
    db = mongomock.MongoClient()["t"]
    db.reports.insert_many([
        {"id": "a", "images": ["A1", "A2"]},
        {"id": "b", "images": ["B1"]},
        {"id": "c", "images": []},
        {"id": "d"},
    ])
    return db


def test_flujo_completo_estado_copiar_verificar_finalizar():
    db = _db_sync()
    e = mg.estado(db)
    assert e["con_fotos_incrustadas"] == 2 and e["pendientes_de_copiar"] == 2

    r = mg.copiar(db, log=lambda *_: None)
    assert r["reportes_copiados"] == 2 and r["fotos_copiadas"] == 3
    assert db.reports.find_one({"id": "a"})["n_images"] == 2
    assert db.report_photos.count_documents({}) == 3
    assert mg.estado(db)["pendientes_de_copiar"] == 0

    # Idempotente: repetir no duplica ni falla.
    mg.copiar(db, log=lambda *_: None)
    assert db.report_photos.count_documents({}) == 3

    v = mg.verificar(db, log=lambda *_: None)
    assert v["verificados_ok"] == 2 and v["con_diferencias"] == 0

    f = mg.finalizar(db, log=lambda *_: None)
    assert f["reportes_finalizados"] == 2
    assert "images" not in db.reports.find_one({"id": "a"})
    # Las fotos siguen disponibles fuera del reporte:
    docs = [db.reports.find_one({"id": "a"}, {"_id": 0})]
    run(fs.hidratar(_wrap(db), docs))
    assert docs[0]["images"] == ["A1", "A2"]


def test_finalizar_no_borra_si_hay_diferencias():
    db = _db_sync()
    mg.copiar(db, log=lambda *_: None)
    db.report_photos.update_one({"report_id": "a", "idx": 1}, {"$set": {"data": "CORRUPTA"}})
    assert mg.verificar(db, log=lambda *_: None)["con_diferencias"] == 1
    f = mg.finalizar(db, log=lambda *_: None)
    assert f["omitidos_por_diferencia"] == 1 and f["reportes_finalizados"] == 1
    assert db.reports.find_one({"id": "a"})["images"] == ["A1", "A2"]   # intacto
    assert "images" not in db.reports.find_one({"id": "b"})


def test_copiar_no_pisa_fotos_nuevas_de_un_reporte_editado():
    db = _db_sync()
    # Simula que, antes de migrar, la app ya escribió la foto 0 nueva del reporte "a".
    db.report_photos.insert_one({"report_id": "a", "idx": 0, "data": "NUEVA"})
    mg.copiar(db, log=lambda *_: None)
    assert db.report_photos.find_one({"report_id": "a", "idx": 0})["data"] == "NUEVA"


def test_finalizar_exige_confirmacion_de_respaldo(capsys, monkeypatch):
    monkeypatch.setattr(mg, "_conectar", lambda: _db_sync())
    assert mg.main(["finalizar"]) == 2
    assert "confirmo-respaldo" in capsys.readouterr().out


def _wrap(sync_db):
    """Pasa una base sync de mongomock al API async de mongomock_motor (misma memoria)."""
    cli = AsyncMongoMockClient()
    adb = cli["t"]
    for d in sync_db.report_photos.find({}, {"_id": 0}):
        run(adb.report_photos.insert_one(d))
    return adb
