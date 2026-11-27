"""Envíos del reporte a los módulos (server.py `_envios_procesar`): un accidente
capturado en el reporte llega a la Cruz de Seguridad, solo desde el área dueña
del módulo, sin duplicarse al reintentar ni borrar nada al editar."""
import asyncio
import os
import sys
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_envios")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

import server  # noqa: E402

mongomock_motor = pytest.importorskip("mongomock_motor")

_PNG = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")


def _esp(area):
    return {"id": f"u-{area}", "role": server.ROLE_ESPECIALISTA, "name": area, "email": "e@x.mx",
            "project_ids": ["p1"], "area_id": area}


SEG, CAL = _esp("a-seg"), _esp("a-cal")
ACCIDENTE = {"uid": "e1", "destino": "seguridad", "texto": "Caída de un trabajador", "jerarquia": "semanal",
             "datos": {"tipo_registro": "accidente_leve", "trabajador": "Persona de prueba"}}


def _correr(prueba):
    db = mongomock_motor.AsyncMongoMockClient()["t"]
    old, server.db = server.db, db
    try:
        async def go():
            await db.projects.insert_one({
                "id": "p1", "name": "Demo",
                "modulos": {"reportes_diarios": {m: True for m in (
                    "seguridad_higiene", "control_calidad", "pruebas_calidad", "impacto_ambiental")}},
                "modulos_areas": {"seguridad_higiene": "a-seg", "control_calidad": "a-cal",
                                  "pruebas_calidad": "a-cal"},
            })
            await db.location_nodes.insert_one({"id": "n1", "project_id": "p1", "name": "ESTACIÓN 1",
                                                "parent_id": None, "depth": 1, "order": 0, "is_leaf": True,
                                                "path": ["n1"], "measurement_type": "cadenamiento"})
            await prueba(db)
        asyncio.run(go())
    finally:
        server.db = old


def _cuerpo(envios, **kw):
    return server.ReportIn(project_id="p1", node_id="n1", measurement_value={"cadenamiento": "0+100"},
                           actividades="x", envios=envios, **kw)


def test_accidente_llega_a_seguridad_y_a_la_cruz_sin_duplicarse():
    async def prueba(db):
        body = _cuerpo([ACCIDENTE], client_id="c1", images=[_PNG])
        res = await server.create_report(body, SEG)
        assert res["envios"] == [{"uid": "e1", "destino": "seguridad", "estado": "creado", "motivo": None}]
        await server.create_report(body, SEG)  # reintento de la cola sin conexión
        regs = await db.seguridad_reportes.find({}).to_list(10)
        assert len(regs) == 1
        r = regs[0]
        assert (r["tipo_registro"], r["trabajador"], r["jerarquia"]) == ("accidente_leve", "Persona de prueba", "semanal")
        assert r["report_id"] == res["id"] and len(r["images"]) == 1 and "ESTACIÓN 1" in r["ubicacion"]
        assert "envios" not in await db.reports.find_one({"id": res["id"]})  # el nombre no queda en el reporte
        cruz = await server.get_seguridad_cruz("p1", mes=r["fecha"][:7], user=SEG)
        assert any(d["tipo"] == "accidente_leve" for d in cruz["dias"])
    _correr(prueba)


def test_otra_area_no_envia_ni_ve_y_el_reporte_no_se_pierde():
    async def prueba(db):
        res = await server.create_report(_cuerpo([ACCIDENTE]), CAL)
        assert res["envios"][0]["estado"] == "omitido" and "área" in res["envios"][0]["motivo"]
        assert await db.reports.count_documents({}) == 1
        assert await db.seguridad_reportes.count_documents({}) == 0
        ok = await server.create_report(_cuerpo([ACCIDENTE]), SEG)
        assert len(await server.list_report_envios(ok["id"], SEG)) == 1
        assert await server.list_report_envios(ok["id"], CAL) == []
    _correr(prueba)


def test_datos_incompletos_se_omiten():
    async def prueba(db):
        res = await server.create_report(_cuerpo([{**ACCIDENTE, "datos": {}}]), SEG)
        assert res["envios"][0] == {"uid": "e1", "destino": "seguridad", "estado": "omitido",
                                    "motivo": "Falta el tipo de accidente"}
    _correr(prueba)


def test_calidad_y_ambiental():
    async def prueba(db):
        envios = [
            {"uid": "c", "destino": "control_calidad", "texto": "Hincado"},
            {"uid": "p", "destino": "prueba_calidad", "texto": "Cilindros", "datos": {"elemento": "zapata"}},
        ]
        await server.create_report(_cuerpo(envios, images=[_PNG, _PNG], photo_captions=["uno", "dos"]), CAL)
        assert sorted([r["pie"] async for r in db.control_calidad.find({})]) == ["dos", "uno"]
        prueba_doc = await db.pruebas_calidad.find_one({})
        assert (prueba_doc["frente"], prueba_doc["elemento"]) == ("ESTACIÓN 1", "zapata")
        # Sin área asignada, ambiental solo lo manda la coordinación.
        amb = {"uid": "m", "destino": "ambiental", "texto": "Derrame", "datos": {"tipo": "incumplimiento"}}
        assert (await server.create_report(_cuerpo([amb]), CAL))["envios"][0]["estado"] == "omitido"
        coord = {"id": "k", "role": server.ROLE_COORD, "name": "Coord", "email": "c@x.mx"}
        assert (await server.create_report(_cuerpo([amb]), coord))["envios"][0]["estado"] == "creado"
    _correr(prueba)


def test_editar_actualiza_sin_pisar_seguimiento_ni_revivir_ni_borrar():
    async def prueba(db):
        res = await server.create_report(_cuerpo([ACCIDENTE]), SEG)
        await db.seguridad_reportes.update_one({}, {"$set": {"seguimiento": "Atendido"}})
        await server.update_report(res["id"], _cuerpo([{**ACCIDENTE, "texto": "Caída corregida"}]), SEG)
        r = await db.seguridad_reportes.find_one({})
        assert (r["descripcion"], r["seguimiento"]) == ("Caída corregida", "Atendido")
        await server.update_report(res["id"], _cuerpo([]), SEG)  # quitar el envío no borra
        assert await db.seguridad_reportes.count_documents({}) == 1
        await db.seguridad_reportes.delete_many({})  # borrado en el módulo
        await server.update_report(res["id"], _cuerpo([{**ACCIDENTE, "texto": "Otra vez"}]), SEG)
        assert await db.seguridad_reportes.count_documents({}) == 0
    _correr(prueba)
