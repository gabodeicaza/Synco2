"""Interruptor de la presentación `auto_fotos`: al exportar, los bloques de estación
(informacion_particular con node_id) se completan con fotos de la semana sin marcar cada bloque."""
import asyncio
import io
import os
import sys
import uuid
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_auto_fotos")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from pptx import Presentation  # noqa: E402

import server  # noqa: E402

PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="


def _n_pics(data: bytes) -> int:
    prs = Presentation(io.BytesIO(data))
    return sum(1 for sl in prs.slides for sh in sl.shapes if sh.shape_type == 13)


def _textos(data: bytes) -> list:
    prs = Presentation(io.BytesIO(data))
    return [sh.text_frame.text for sl in prs.slides for sh in sl.shapes if sh.has_text_frame]


async def _exportar(pid, pres_id, user) -> bytes:
    resp = await server.export_presentacion_pptx(pid, pres_id, user)
    return b"".join([c async for c in resp.body_iterator])


async def _scenario():
    pid, uid = str(uuid.uuid4()), str(uuid.uuid4())
    user = {"id": uid, "name": "Coord", "role": server.ROLE_COORD, "project_ids": [pid]}
    await server.db.projects.insert_one({"id": pid, "name": "P"})
    now = datetime.now(timezone.utc)
    nid = str(uuid.uuid4())
    await server.db.location_nodes.insert_one({"id": nid, "project_id": pid, "parent_id": None, "name": "Estación 1",
                                               "depth": 0, "order": 0, "is_leaf": True, "tipo_nodo": "estacion"})
    await server.db.reports.insert_one({
        "project_id": pid, "id": str(uuid.uuid4()), "node_id": nid, "node_path_ids": [nid],
        "node_path_names": ["Estación 1"], "title": "Colado", "images": [PNG_B64] * 3, "created_at": now})
    # Un poste colgado del intertramo cuyo reporte NO trae el intertramo en node_path_ids (ruta incompleta).
    poste = str(uuid.uuid4())
    await server.db.location_nodes.insert_one({"id": poste, "project_id": pid, "parent_id": nid, "name": "Poste 1",
                                               "depth": 1, "order": 0, "is_leaf": True})
    await server.db.reports.insert_one({
        "project_id": pid, "id": str(uuid.uuid4()), "node_id": poste, "node_path_ids": [poste],
        "node_path_names": ["Poste 1"], "title": "Poste", "images": [PNG_B64] * 2, "created_at": now,
        "actividades": "Armado de acero"})
    try:
        pres = await server.create_presentacion(
            pid, server.PresentacionIn(project_id=pid, fecha=now.date().isoformat()), user)
        sec = await server.create_presentacion_seccion(
            pid, pres["id"], server.PresentacionSeccionIn(tipo="informacion_particular"), user)
        sec_id = sec["id"] if isinstance(sec, dict) else sec.id
        await server.update_informacion_particular(
            pid, pres["id"], sec_id,
            server.InformacionParticularBloquesPatch(bloques=[server.InformacionParticularBloqueIn(titulo="E1", node_id=nid)]),
            user)

        assert _n_pics(await _exportar(pid, pres["id"], user)) == 0          # interruptor apagado: sin fotos

        out = await server.update_presentacion(pid, pres["id"], server.PresentacionPatch(auto_fotos=True), user)
        assert out["auto_fotos"] is True
        data = await _exportar(pid, pres["id"], user)
        assert _n_pics(data) == 5                                            # encendido: 3 del intertramo + 2 de su poste
        assert any("Poste 1: Armado de acero" in t for t in _textos(data))   # actividades tomadas de los reportes

        await server.update_presentacion(pid, pres["id"], server.PresentacionPatch(auto_fotos=False), user)
        assert _n_pics(await _exportar(pid, pres["id"], user)) == 0
    finally:
        await server.db.projects.delete_one({"id": pid})
        await server.db.presentaciones.delete_many({"project_id": pid})
        await server.db.reports.delete_many({"project_id": pid})
        await server.db.location_nodes.delete_many({"project_id": pid})


def test_auto_fotos_interruptor():
    asyncio.run(_scenario())
