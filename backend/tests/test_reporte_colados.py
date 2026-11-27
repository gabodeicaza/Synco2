"""El reporte "Calidad - Colados" alimenta la trazabilidad de concreto
(server.py `_colado_desde_reporte`): una olla por reporte, volumen sumado."""
import asyncio
import os
import sys
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_colados")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

import server  # noqa: E402

mongomock_motor = pytest.importorskip("mongomock_motor")

USER = {"id": "u1", "role": server.ROLE_ESPECIALISTA, "name": "Calidad", "email": "q@x.mx", "project_ids": ["p1"]}


def _correr(prueba, modulos=None):
    db = mongomock_motor.AsyncMongoMockClient()["t"]
    old, server.db = server.db, db
    try:
        async def go():
            await db.projects.insert_one({"id": "p1", "name": "Demo", "modulos": {
                "reportes_diarios": {"control_calidad": True} if modulos is None else modulos}})
            await db.location_nodes.insert_one({"id": "n1", "project_id": "p1", "name": "ZAPATA 3",
                                                "parent_id": None, "depth": 1, "order": 0, "is_leaf": True,
                                                "path": ["n1"], "measurement_type": "cadenamiento"})
            await db.report_templates.insert_one({"id": "t1", "code": "calidad_colados", "fields": []})
            await prueba(db)
        asyncio.run(go())
    finally:
        server.db = old


def _cuerpo(datos, template_id="t1", **kw):
    return server.ReportIn(project_id="p1", node_id="n1", measurement_value={"cadenamiento": "0+100"},
                           template_id=template_id, dynamic_data=datos, **kw)


OLLA_1 = {"vol_olla_m3": 7, "vol_vaciado_elemento_m3": 6.5, "revenimiento_cm": 14, "temperatura_c": 24,
          "hora_salida_planta": "08:00", "hora_llegada_obra": "08:40", "hora_vaciado": "08:50",
          "hora_finalizacion": "09:10", "vol_teorico_m3": 20}
OLLA_2 = {"vol_olla_m3": 7, "junta_fria": True}


def test_dos_ollas_forman_un_colado_y_suman_volumen():
    async def prueba(db):
        body = _cuerpo(OLLA_1, title="Zapata Z-3", client_id="c1")
        res = await server.create_report(body, USER)
        assert res["envios"] == [{"uid": "colado", "destino": "colado", "estado": "creado", "motivo": None}]
        await server.create_report(body, USER)  # reintento: no duplica la olla
        await server.create_report(_cuerpo(OLLA_2, title="Zapata Z-3"), USER)
        colados = await db.trazabilidad_concreto.find({}).to_list(10)
        assert len(colados) == 1
        c = colados[0]
        assert (c["ubicacion"], c["elemento"], c["vol_total"]) == ("ZAPATA 3", "Zapata Z-3", "13.5")
        assert c["vol_arribo"] == ["7", "7"] and c["hora_salida"] == ["08:00", ""]
        assert c["supervision"]["rev"] == ["14", ""] and c["supervision"]["temp"] == ["24", ""]
        assert "vol. teórico 20 m³" in c["observaciones"] and "Olla 2: JUNTA FRÍA" in c["observaciones"]
    _correr(prueba)


def test_editar_corrige_su_olla_sin_pisar_lo_cambiado_en_el_modulo():
    async def prueba(db):
        res = await server.create_report(_cuerpo(OLLA_1), USER)
        await db.trazabilidad_concreto.update_one({}, {"$set": {"supervision.temp": ["99"]}})
        await server.update_report(res["id"], _cuerpo({**OLLA_1, "vol_vaciado_elemento_m3": 7,
                                                       "revenimiento_cm": 15}), USER)
        c = await db.trazabilidad_concreto.find_one({})
        assert (c["vol_total"], c["supervision"]["rev"], c["supervision"]["temp"]) == ("7", ["15"], ["99"])
        await db.trazabilidad_concreto.delete_many({})  # borrado en el módulo: no se revive
        await server.update_report(res["id"], _cuerpo(OLLA_2), USER)
        assert await db.trazabilidad_concreto.count_documents({}) == 0
    _correr(prueba)


def test_otras_plantillas_o_sin_datos_no_crean_colado():
    async def prueba(db):
        assert (await server.create_report(_cuerpo(OLLA_1, template_id="otra"), USER))["envios"] == []
        res = await server.create_report(_cuerpo({}), USER)
        assert res["envios"][0]["estado"] == "omitido"
        assert await db.trazabilidad_concreto.count_documents({}) == 0
    _correr(prueba)


def test_modulo_apagado_avisa_y_guarda_el_reporte():
    async def prueba(db):
        res = await server.create_report(_cuerpo(OLLA_1), USER)
        assert "no está activado" in res["envios"][0]["motivo"]
        assert await db.reports.count_documents({}) == 1
    _correr(prueba, modulos={})


def test_script_pasa_los_reportes_de_hoy_una_sola_vez():
    import pasar_colados

    async def prueba(db):
        for datos in (OLLA_1, OLLA_2):
            await server.create_report(_cuerpo(datos), USER)
        # Como si se hubieran enviado antes de que existiera el paso automático.
        await db.trazabilidad_concreto.delete_many({})
        await db.report_colados.delete_many({})
        previa = await pasar_colados.pasar(None, aplicar=False)
        assert previa[-1].endswith("13.5 m³") and await db.trazabilidad_concreto.count_documents({}) == 0
        await pasar_colados.pasar(None, aplicar=True)
        again = await pasar_colados.pasar(None, aplicar=True)
        assert again[-1] == "Pasaron: 0 m³"
        assert (await db.trazabilidad_concreto.find_one({}))["vol_total"] == "13.5"
    _correr(prueba)
