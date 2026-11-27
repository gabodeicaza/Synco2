"""Ficha del proyecto y resumen del periodo (formato Innova): datos_contrato con los
campos de la ficha, captura/consulta del resumen y su salida en los informes
diario / semanal / mensual. Mongo simulada (`mongomock-motor`)."""
import asyncio
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_ficha_resumen")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from fastapi import HTTPException  # noqa: E402
from pydantic import ValidationError  # noqa: E402

import server  # noqa: E402

pytest.importorskip("mongomock_motor")
COORD = {"id": "u1", "role": server.ROLE_COORD, "name": "Coord", "email": "c@x.mx", "project_ids": ["p1"]}
CATS = ("reportes_diarios", "reportes_semanales", "reportes_mensuales")
INNOVA = {
    "id": "p1", "name": "Villa del Real", "constructora": "Constructora Base", "contract_number": "C-BASE",
    "cliente_principal": "Innova Schools", "start_date": "2026-01-05", "end_date": "2026-12-18",
    "modulos": {c: {"resumen_periodo": True} for c in CATS},
    "datos_contrato": {
        "obra": {"empresa": "ALFA SA", "contrato": "INV-VR-01", "ubicacion": "Tecámac, Estado de México",
                 "monto": "$10,000,000.00", "plazo_dias": "347"},
        "supervision": {"servicio": "Supervisión técnica y control de calidad", "residente": "Ing. Ana Pérez"},
    },
}


def _con_db(fn):
    from mongomock_motor import AsyncMongoMockClient
    db = AsyncMongoMockClient()["t"]
    old = server.db
    server.db = db
    try:
        return asyncio.run(fn(db))
    finally:
        server.db = old


def _ventana(dia: str, dias: int = 0):
    from datetime import timedelta
    fin = datetime.fromisoformat(dia).replace(tzinfo=server.MX_TZ) + timedelta(hours=23, minutes=59)
    return fin - timedelta(days=dias, hours=23, minutes=59), fin


# ------------------------------------------------------------------ ficha
def test_ficha_junta_datos_del_contrato_y_base_del_proyecto():
    filas = dict((k, v) for k, v in server._ficha_proyecto_filas(INNOVA))
    assert filas["CLIENTE"] == "Innova Schools"
    assert filas["SERVICIO"] == "Supervisión técnica y control de calidad"
    assert filas["UBICACIÓN"] == "Tecámac, Estado de México"
    assert filas["CONTRATO"] == "INV-VR-01" and filas["CONTRATISTA DE OBRA"] == "ALFA SA"
    assert filas["PLAZO"] == "347 días · 05/01/2026 – 18/12/2026"
    assert filas["RESIDENTE DE SUPERVISIÓN"] == "Ing. Ana Pérez"
    assert filas["MONTO DE OBRA SUPERVISADA"] == "$10,000,000.00"


def test_ficha_omite_lo_que_no_tiene_y_cae_a_los_datos_base():
    filas = server._ficha_proyecto_filas({"id": "x", "constructora": "Base SA", "contract_number": "C-9"})
    assert filas == [["CONTRATO", "C-9"], ["CONTRATISTA DE OBRA", "Base SA"]]
    assert server._ficha_proyecto_filas({"id": "x"}) == []


def test_los_campos_de_ficha_no_cambian_la_hoja_de_contrato():
    # Solo residente / servicio / plazo: la hoja "DATOS DE CONTRATO" no debe aparecer
    proj = {"id": "x", "datos_contrato": {"supervision": {"residente": "Ing. X", "servicio": "S"},
                                          "obra": {"plazo_dias": "100"}}}
    assert server._contrato_bloques(proj) == []
    assert server._sanitize_datos_contrato(proj["datos_contrato"])["supervision"]["residente"] == "Ing. X"


# ------------------------------------------------------------------ semáforo
@pytest.mark.parametrize("fisico,programado,esperado", [
    (50.0, 50.0, "verde"), (47.0, 50.0, "verde"), (45.0, 50.0, "verde"),   # −5 es el límite verde
    (44.9, 50.0, "ambar"), (35.0, 50.0, "ambar"), (34.9, 50.0, "rojo"), (10.0, 80.0, "rojo"),
    (60.0, 50.0, "verde"),
])
def test_estatus_sale_de_la_desviacion(fisico, programado, esperado):
    assert server._resumen_estatus({"avance_fisico": fisico, "programado": programado}) == esperado


def test_estatus_capturado_manda_y_sin_datos_no_hay_estatus():
    assert server._resumen_estatus({"avance_fisico": 10, "programado": 80, "estatus": "verde"}) == "verde"
    assert server._resumen_estatus({"avance_fisico": 10}) is None
    assert server._resumen_estatus({}) is None


def test_bloques_del_resumen():
    doc = {"avance_fisico": 42.5, "programado": 45.0, "avance_financiero": 40.0, "estimado": "$4,000,000.00",
           "mensajes": ["Se coló la losa", "  ", "Falta definir acabado"]}
    b = server._resumen_periodo_bloques(doc)
    assert b[0] == {"type": "summary", "text": "ESTATUS GENERAL: EN TIEMPO"}
    filas = dict((r[0], r[1]) for r in b[1]["rows"])
    assert filas["Avance físico"] == "42.5%" and filas["Avance físico programado"] == "45%"
    assert filas["Desviación"] == "-2.5 pts vs. programa" and filas["Monto estimado"] == "$4,000,000.00"
    assert [i["body"] for i in b[2]["items"]] == ["Se coló la losa", "Falta definir acabado"]
    assert [i["title"] for i in b[2]["items"]] == ["01", "02"]
    assert server._resumen_periodo_bloques({}) == []


# ------------------------------------------------------------------ captura
def test_validaciones_del_resumen():
    base = dict(jerarquia="semanal", fecha_corte="2026-11-01")
    with pytest.raises(ValidationError):
        server.ResumenPeriodoIn(**base, avance_fisico=101)
    with pytest.raises(ValidationError):
        server.ResumenPeriodoIn(**base, estatus="azul")
    with pytest.raises(ValidationError):
        server.ResumenPeriodoIn(**base, mensajes=["a"] * 6)
    with pytest.raises(ValidationError):
        server.ResumenPeriodoIn(jerarquia="anual", fecha_corte="2026-11-01")


def test_upsert_un_solo_resumen_por_informe_y_borrado():
    async def go(db):
        await db.projects.insert_one(dict(INNOVA))
        a = await server.upsert_resumen_periodo(
            "p1", server.ResumenPeriodoIn(jerarquia="semanal", fecha_corte="2026-11-01", avance_fisico=40, programado=50,
                                          mensajes=["uno", " "]), COORD)
        assert a["desviacion"] == -10.0 and a["estatus_efectivo"] == "ambar" and a["mensajes"] == ["uno"]
        b = await server.upsert_resumen_periodo(
            "p1", server.ResumenPeriodoIn(jerarquia="semanal", fecha_corte="2026-11-01", avance_fisico=48, programado=50,
                                          estimado="  $1.00 "), COORD)
        assert b["id"] == a["id"] and b["estatus_efectivo"] == "verde" and b["estimado"] == "$1.00"
        otro = await server.upsert_resumen_periodo(
            "p1", server.ResumenPeriodoIn(jerarquia="mensual", fecha_corte="2026-11-01"), COORD)
        assert otro["id"] != a["id"]
        assert len(await server.list_resumenes_periodo("p1", None, 50, COORD)) == 2
        assert [r["id"] for r in await server.list_resumenes_periodo("p1", "mensual", 50, COORD)] == [otro["id"]]
        with pytest.raises(HTTPException) as e:
            await server.upsert_resumen_periodo(
                "p1", server.ResumenPeriodoIn(jerarquia="semanal", fecha_corte="01/11/2026"), COORD)
        assert e.value.status_code == 400
        await server.delete_resumen_periodo("p1", a["id"], COORD)
        with pytest.raises(HTTPException) as e:
            await server.delete_resumen_periodo("p1", a["id"], COORD)
        assert e.value.status_code == 404
    _con_db(go)


def test_no_se_captura_con_el_modulo_apagado():
    async def go(db):
        await db.projects.insert_one({"id": "p1", "name": "X", "modulos": {c: {} for c in CATS}})
        with pytest.raises(HTTPException) as e:
            await server.upsert_resumen_periodo(
                "p1", server.ResumenPeriodoIn(jerarquia="diario", fecha_corte="2026-11-01"), COORD)
        assert e.value.status_code == 403
    _con_db(go)


# ------------------------------------------------------------------ informes
def test_el_informe_imprime_ficha_y_el_resumen_de_su_jerarquia():
    async def go(db):
        await db.projects.insert_one(dict(INNOVA))
        for jer, fisico in (("diario", 11), ("semanal", 22), ("mensual", 33)):
            await server.upsert_resumen_periodo(
                "p1", server.ResumenPeriodoIn(jerarquia=jer, fecha_corte="2026-11-01", avance_fisico=fisico, programado=fisico), COORD)
        for cat, fisico in (("reportes_diarios", "11%"), ("reportes_semanales", "22%"), ("reportes_mensuales", "33%")):
            ini, fin = _ventana("2026-11-01", 6 if cat == "reportes_semanales" else 0)
            proj = await db.projects.find_one({"id": "p1"})
            out = await server._gather_modulos_export_data("p1", proj, ini, fin, cat)
            assert "ficha_proyecto" not in out  # ya no es módulo: la pone cada motor tras la portada
            assert fisico in repr(out["resumen_periodo"]), cat
            # el resumen abre la sección de módulos
            claves = [k for k, v in out.items() if v]
            assert claves[0] == "resumen_periodo"
    _con_db(go)


def test_sin_resumen_en_la_ventana_o_con_el_modulo_apagado_no_se_imprime():
    async def go(db):
        await db.projects.insert_one(dict(INNOVA))
        await server.upsert_resumen_periodo(
            "p1", server.ResumenPeriodoIn(jerarquia="semanal", fecha_corte="2026-10-01", avance_fisico=5), COORD)
        proj = await db.projects.find_one({"id": "p1"})
        ini, fin = _ventana("2026-11-01", 6)
        out = await server._gather_modulos_export_data("p1", proj, ini, fin, "reportes_semanales")
        assert out["resumen_periodo"] is None
        apagado = dict(proj, modulos={c: {} for c in CATS})
        out = await server._gather_modulos_export_data("p1", apagado, ini, fin, "reportes_semanales")
        assert out["resumen_periodo"] is None
        # la ficha no depende de ningún interruptor
        assert server._ficha_proyecto_seccion(apagado)["titulo"] == "FICHA DEL PROYECTO"
    _con_db(go)


# ------------------------------------------------------------------ hitos / riesgos (Creador de módulos)
def _campo(id_, etiqueta, tipo, **extra):
    return {"id": id_, "etiqueta": etiqueta, "tipo": tipo, "requerido": False, "en_informe": True,
            "agregacion": "ninguna", "visible_si": None, **extra}


def _salida_acumulada():
    return {c: {"modo": "tabla", "periodo": "acumulado"} for c in CATS}


def test_hitos_y_riesgos_salen_acumulados_en_los_tres_informes_y_lo_cerrado_se_oculta():
    """Misma definición que las plantillas Innova del frontend (customModules.ts)."""
    async def go(db):
        await db.projects.insert_one({"id": "p1", "name": "X", "modulos": {c: {} for c in CATS}})
        estatus = _campo("estatus", "Estatus", "seleccion", opciones=["Programado", "En proceso", "Concluido"],
                         estatus=True, cierre=["Concluido"], valor_defecto="Programado", requerido=True)
        hitos = await server.create_custom_module("p1", {
            "nombre": "Hitos del programa", "icono": "flag-outline", "salida": _salida_acumulada(),
            "opciones": {"mostrar_fecha": False, "mostrar_totales": False, "ocultar_cerrados": False},
            "campos": [_campo("hito", "Hito", "texto", requerido=True), _campo("programado", "Fecha programada", "fecha"),
                       _campo("real", "Fecha real", "fecha"), estatus],
        }, COORD)
        est_r = _campo("estatus", "Estatus", "seleccion", opciones=["Abierto", "En proceso", "Cerrado"],
                       estatus=True, cierre=["Cerrado"], valor_defecto="Abierto", requerido=True)
        riesgos = await server.create_custom_module("p1", {
            "nombre": "Riesgos y desviaciones", "icono": "warning-outline", "salida": _salida_acumulada(),
            "opciones": {"mostrar_fecha": False, "mostrar_totales": False, "ocultar_cerrados": True},
            "campos": [_campo("riesgo", "Riesgo o desviación", "texto", requerido=True),
                       _campo("nivel", "Nivel", "seleccion", opciones=["Alto", "Medio", "Bajo"]), est_r],
        }, COORD)
        hoy = datetime.now(server.MX_TZ).date().isoformat()
        for v in ({"hito": "Cimentación", "programado": "2026-03-01", "real": "2026-03-04", "estatus": "Concluido"},
                  {"hito": "Estructura", "programado": "2026-07-01", "estatus": "En proceso"}):
            await server.create_custom_module_record("p1", hitos["id"], {"fecha": hoy, "valores": v}, COORD)
        for v in ({"riesgo": "Lluvias", "nivel": "Alto", "estatus": "Abierto"},
                  {"riesgo": "Retraso de acero", "nivel": "Medio", "estatus": "Cerrado"}):
            await server.create_custom_module_record("p1", riesgos["id"], {"fecha": hoy, "valores": v}, COORD)
        from datetime import date as _date, timedelta as _td
        manana = (_date.fromisoformat(hoy) + _td(days=1)).isoformat()
        for cat in CATS:
            # El día que se cierra, el riesgo cerrado aún sale (es el informe donde se cerró)...
            ini, fin = _ventana(hoy, 0)
            out = await server._cm_secciones_export("p1", cat, ini, fin)
            assert "Retraso de acero" in repr(out[f"custom_{riesgos['id']}"]), cat
            # ...y al día siguiente ya no, pero lo vigente y todos los hitos (también el concluido) siguen.
            ini, fin = _ventana(manana, 0)
            out = await server._cm_secciones_export("p1", cat, ini, fin)
            texto_h = repr(out[f"custom_{hitos['id']}"])
            assert "Cimentación" in texto_h and "Estructura" in texto_h and "Concluido" in texto_h, cat
            texto_r = repr(out[f"custom_{riesgos['id']}"])
            assert "Lluvias" in texto_r and "Retraso de acero" not in texto_r, cat
    _con_db(go)


def test_edificacion_enciende_resumen_en_los_tres_informes():
    m = server.modulos_por_defecto_de_tipo("edificacion")
    assert all(m[c]["resumen_periodo"] for c in CATS)
    g = server.modulos_por_defecto_de_tipo("generica")
    assert not any(g[c]["resumen_periodo"] for c in CATS)


# ------------------------------------------------------------------ la ficha sale siempre
@pytest.mark.parametrize("formato", ["pdf", "pptx", "docx"])
@pytest.mark.parametrize("periodo,tipo", [("today", "diario"), ("week", "semanal"), ("month", "mensual")])
def test_la_ficha_abre_el_informe_sin_encender_nada(formato, periodo, tipo):
    from test_capa_financiera import _texto

    async def go(db):
        await db.projects.insert_one(dict(INNOVA, modulos={c: {} for c in CATS}))
        common = dict(pid="p1", period=periodo, period_type=tipo, area_id=None, scope=None, user=COORD)
        extra = dict(recuento_nivel=None, recuento_node_ids=None, recuento_sin_datos=None)
        if formato == "pdf":
            resp = await server.export_reports_pdf(**common, **extra, estructura_solo=False)
        elif formato == "pptx":
            resp = await server.export_reports_pptx(**common, **extra)
        else:
            resp = await server.export_reports_docx(**common)
        return b"".join([c async for c in resp.body_iterator])
    data = _con_db(go)
    if formato == "docx":  # en el orden del documento (`_texto` junta párrafos y tablas aparte)
        import io

        from docx import Document
        texto = " ".join(t.text or "" for t in Document(io.BytesIO(data)).element.body.iter() if t.tag.endswith("}t"))
    else:
        texto = _texto(formato, data)
    for esperado in ("FICHA DEL PROYECTO", "Innova Schools", "Ing. Ana Pérez", "347 días"):
        assert esperado in texto, f"falta {esperado!r}"
    # la ficha va antes de la hoja de contrato ("EMPRESA:" solo existe en esa hoja)
    assert texto.index("Ing. Ana Pérez") < texto.index("EMPRESA:")


def test_fondos_de_plantilla_no_se_recorren_por_la_ficha(tmp_path):
    """Portada → ficha → Datos generales: el fondo "Mapa" sigue siendo el de Datos generales."""
    import io

    from pypdf import PdfReader
    from reportlab.pdfgen import canvas

    def pdf(textos):
        buf = io.BytesIO()
        c = canvas.Canvas(buf)
        for t in textos:
            c.drawString(50, 50, t)
            c.showPage()
        c.save()
        return buf.getvalue()

    tpl = tmp_path / "tpl.pdf"
    tpl.write_bytes(pdf(["FONDO-PORTADA", "FONDO-MAPA", "FONDO-LIENZO"]))
    out = server._overlay_pdf_on_template(pdf(["portada", "ficha", "mapa", "resto"]), str(tpl), [], [], 1, 1)
    fondos = [next(f for f in ("PORTADA", "MAPA", "LIENZO") if f"FONDO-{f}" in p.extract_text())
              for p in PdfReader(io.BytesIO(out)).pages]
    assert fondos == ["PORTADA", "LIENZO", "MAPA", "LIENZO"]
