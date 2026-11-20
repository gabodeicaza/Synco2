"""Informe de supervisión mensual (formato Innova / plantilla LabDirac): armado de datos
desde Dirac y SynCo, y PPTX resultante. Mongo simulada (`mongomock-motor`)."""
import asyncio
import io
import os
import sys
from datetime import date, datetime
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_informe_innova")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402
from pptx import Presentation  # noqa: E402

import server  # noqa: E402

pytest.importorskip("mongomock_motor")

PROYECTO = {
    "id": "p1", "name": "Centro Escolar Metepec", "constructora": "", "contract_number": "",
    "cliente_principal": "Innova Schools", "start_date": "2026-06-01", "end_date": "2027-03-31",
    "datos_contrato": {"obra": {"ubicacion": "Metepec, Estado de México"}},
}


def _dirac():
    def concepto(desc, ini, fin, pu, cant, regs, estatus="en_ejecucion", atraso=0):
        return {
            "id": desc, "descripcion": desc, "fecha_inicio": ini, "fecha_fin": fin, "pu": pu, "cantidad": cant,
            "estado_ejecucion": {"estatus": estatus, "dias_atraso": atraso},
            "avance_fisico": {"registros": [{"fecha_hora": f, "cantidad_confirmada": q} for f, q in regs]},
        }

    return {
        "contrato": {"id_contrato": "INV-MET-01", "contratista": "Constructora Alfa SA", "obra": "Centro Escolar Metepec",
                     "importe": "10000000", "fecha_inicio": "2026-06-01", "fecha_final": "2027-03-31"},
        "totales": {"importe": "10000000", "importe_ejecutado": "3000000",
                    "porcentaje_avance_fisico": "31.5", "porcentaje_avance_financiero": "28"},
        "avance_programado_del_contrato": [
            {"fecha": f"2026-{m:02d}-28", "importe": "1000000"} for m in range(6, 12)],
        "estimaciones": [{"numero_estimacion": 1, "importe": "2800000", "fecha_fin": "2026-09-30", "estatus": "PAGADA", "pagado": True}],
        "frentes": [
            {"frente": 1, "descripcion": "Cimentación", "totales": {"importe": "4000000", "porcentaje_avance_fisico": "100"},
             "avance_programado": [{"fecha": "2026-08-31", "importe": "4000000"}],
             "conceptos": [concepto("Zapatas corridas", "2026-06-15", "2026-09-30", "1000", "4000", [("2026-11-04", 120)], "terminado")]},
            {"frente": 2, "descripcion": "Estructura", "totales": {"importe": "4000000", "porcentaje_avance_fisico": "40"},
             "avance_programado": [{"fecha": "2026-10-31", "importe": "2000000"}, {"fecha": "2026-12-31", "importe": "2000000"}],
             "conceptos": [concepto("Columnas planta baja", "2026-09-01", "2026-12-31", "800", "5000", [("2026-11-10", 300)], atraso=12),
                           concepto("Losa de entrepiso", "2026-12-01", "2027-02-28", "900", "1000", [])]},
            {"frente": 3, "descripcion": "Instalaciones", "totales": {"importe": "2000000", "porcentaje_avance_fisico": "0"},
             "conceptos": [concepto("Red hidráulica", "2027-01-01", "2027-03-01", "100", "20000", [], "pendiente")]},
        ],
    }


def _correr(fn, dirac=None, proyecto=None):
    from mongomock_motor import AsyncMongoMockClient
    db = AsyncMongoMockClient()["t"]
    old_db, old_dirac = server.db, server._dirac_datos_proyecto

    async def falso(pid, project=None, refresh=False):
        return dirac

    server.db, server._dirac_datos_proyecto = db, falso
    try:
        async def _run():
            await db.projects.insert_one({**(proyecto or PROYECTO)})
            return await fn(db)
        return asyncio.run(_run())
    finally:
        server.db, server._dirac_datos_proyecto = old_db, old_dirac


def _textos(pptx_bytes: bytes):
    prs = Presentation(io.BytesIO(pptx_bytes))
    return prs, ["\n".join(sh.text_frame.text for sh in s.shapes if sh.has_text_frame) for s in prs.slides]


def test_sin_datos_sale_la_plantilla_con_marcadores():
    async def go(db):
        ctx = await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1))
        return ctx, server._innova_construir_pptx(ctx)

    ctx, blob = _correr(go)
    claves = {f["clave"] for f in ctx["faltantes"]}
    assert {"dirac", "contrato", "contratista", "residente", "monto", "avance_fisico", "frentes", "curva"} <= claves
    prs, textos = _textos(blob)
    assert len(prs.slides) == 14  # la plantilla menos la foto destacada (no hay fotos)
    assert "No. 06" in textos[0] and "Noviembre 2026" in textos[0]  # número calculado desde el inicio del proyecto
    assert "[Empresa constructora]" in textos[1] and "Metepec, Estado de México" in textos[1]
    assert "[__]%" in textos[2] and "POR DEFINIR" in textos[2]


def test_con_dirac_llena_resumen_frentes_curva_e_hitos():
    async def go(db):
        ctx = await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1), corte=date(2026, 11, 20))
        return ctx, server._innova_construir_pptx(ctx)

    ctx, blob = _correr(go, dirac=_dirac())
    r = ctx["resumen"]
    assert r["fisico_txt"] == "31.5%" and r["financiero_txt"] == "28.0%"
    assert r["programado_txt"].endswith("%") and "__" not in r["programado_txt"]
    assert r["estatus"] in ("verde", "ambar", "rojo")
    assert ctx["ficha"][4][1] == "Constructora Alfa SA" and ctx["ficha"][3][1] == "No. INV-MET-01"
    assert [f["nombre"] for f in ctx["frentes"]] == ["Cimentación", "Estructura", "Instalaciones"]
    assert ctx["frentes"][0]["prog"] == 100.0 and ctx["frentes"][1]["prog"] == 50.0
    assert ctx["curva"] and ctx["curva"]["real"][ctx["curva"]["corte"]] is not None
    assert [n for n, _ in ctx["actividades"]["realizadas"]] == ["Cimentación", "Estructura"]
    assert [h["estatus"] for h in ctx["hitos"]] == ["Concluido", "En proceso", "Programado"]
    assert "Instalaciones" in ctx["proximo_hito"] or "Estructura" in ctx["proximo_hito"]
    assert not any(f["clave"] in ("frentes", "curva", "avance_fisico", "contratista") for f in ctx["faltantes"])
    prs, textos = _textos(blob)
    assert any("Cimentación" in t and "100.0%" in t.replace("92.0% / 100.0%", "100.0%") or "Cimentación" in t for t in textos)


def test_lo_capturado_a_mano_manda_sobre_dirac_y_los_modulos_alimentan_las_tablas():
    async def go(db):
        await db.resumenes_periodo.insert_one({
            "id": "r1", "project_id": "p1", "jerarquia": "mensual", "fecha_corte": "2026-11-30", "avance_fisico": 40.0,
            "programado": 60.0, "estatus": "rojo", "mensajes": ["Se concluyó la cimentación"], "fuente": "manual"})
        campo = lambda i, t, **k: {"id": i, "etiqueta": i, "tipo": t, **k}  # noqa: E731
        await db.custom_modules.insert_one({
            "id": "m-ries", "project_id": "p1", "activo": True,
            "campos": [campo("riesgo", "texto"), campo("nivel", "seleccion"), campo("accion", "texto"),
                       campo("responsable", "texto"), campo("estatus", "seleccion", estatus=True, cierre=["Cerrado"])]})
        await db.custom_module_records.insert_many([
            {"project_id": "p1", "module_id": "m-ries", "fecha": "2026-11-02",
             "valores": {"riesgo": "Lluvias", "nivel": "Alto", "accion": "Cubrir", "responsable": "Contratista", "estatus": "Abierto"}},
            {"project_id": "p1", "module_id": "m-ries", "fecha": "2026-11-03",
             "valores": {"riesgo": "Ya resuelto", "nivel": "Bajo", "estatus": "Cerrado"}}])
        await db.custom_modules.insert_one({
            "id": "m-ens", "project_id": "p1", "activo": True,
            "campos": [campo("ensaye", "texto"), campo("elemento", "texto"), campo("norma", "texto"), campo("muestras", "numero"),
                       campo("resultado", "texto"), campo("unidad", "texto"), campo("dictamen", "seleccion")]})
        await db.custom_module_records.insert_many([
            {"project_id": "p1", "module_id": "m-ens", "fecha": "2026-11-05",
             "valores": {"ensaye": "Compresión", "elemento": "Zapatas", "norma": "NMX-C-083", "muestras": 6, "resultado": "255", "unidad": "kg/cm²", "dictamen": "Cumple"}},
            {"project_id": "p1", "module_id": "m-ens", "fecha": "2026-11-06",
             "valores": {"ensaye": "Revenimiento", "elemento": "Columnas", "norma": "NMX-C-156", "muestras": 2, "resultado": "7", "unidad": "cm", "dictamen": "No cumple"}},
            {"project_id": "p1", "module_id": "m-ens", "fecha": "2026-10-05", "valores": {"ensaye": "De otro mes", "dictamen": "Cumple"}}])
        return await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1), "7")

    ctx = _correr(go, dirac=_dirac())
    assert ctx["resumen"]["fisico_txt"] == "40.0%" and ctx["resumen"]["estatus"] == "rojo"
    assert ctx["resumen"]["mensajes"][0] == "Se concluyó la cimentación"
    assert ctx["informe_txt"] == "No. 7"
    assert ctx["riesgos"][0][:2] == ["Lluvias", "Alto"] and len(ctx["riesgos"]) == 1
    e = ctx["ensayes"]
    assert (e["total_txt"], e["conformes_txt"], e["no_conformes_txt"]) == ("2", "1", "1")
    assert e["filas"][0][4] == "255 kg/cm²"


def test_paginacion_de_frentes_y_tablas_largas():
    async def go(db):
        ctx = await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1))
        ctx["frentes"] = [{"nombre": f"Frente {i}", "real": i * 4.0, "prog": i * 5.0} for i in range(1, 20)]
        ctx["riesgos"] = [[f"Riesgo {i}", "Alto", "Acción"] for i in range(12)]
        ctx["hitos"] = [{"hito": f"Hito {i}", "estatus": "Programado", "programado": "", "real": "", "condicion": ""} for i in range(6)]
        return server._innova_construir_pptx(ctx)

    prs, textos = _textos(_correr(go))
    assert sum("Avance por frente de obra" in t for t in textos) == 3  # 19 frentes / 8 por hoja
    assert sum("Riesgos, pendientes y acuerdos" in t for t in textos) == 2


async def _con_fotos(db, n=5):
    import base64
    from PIL import Image
    for i in range(n):
        buf = io.BytesIO()
        Image.new("RGB", (1600, 900), (40 * i + 30, 120, 200 - 30 * i)).save(buf, "JPEG")
        await db.reports.insert_one({
            "id": f"rep{i}", "project_id": "p1", "created_at": datetime(2026, 11, 3 + i, 15, 0, tzinfo=server.MX_TZ),
            "title": f"Colado de columnas eje {i}", "node_path_names": ["Estructura", f"Nivel {i}"],
            "images": [base64.b64encode(buf.getvalue()).decode()], "photo_captions": [f"Colado de columnas eje {i}"]})


def test_fotos_del_mes_van_a_la_foto_destacada_y_a_las_hojas_de_tres():
    async def go(db):
        await _con_fotos(db, 5)
        ctx = await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1))
        return ctx, server._innova_construir_pptx(ctx)

    ctx, blob = _correr(go)
    assert len(ctx["fotos"]) == 5 and ctx["fotos"][0]["frente"] == "Estructura" and "fotos" not in {f["clave"] for f in ctx["faltantes"]}
    prs, textos = _textos(blob)
    assert sum("REGISTRO FOTOGRÁFICO" in t for t in textos) == 1  # la destacada
    assert sum("Registro fotográfico del periodo" in t for t in textos) == 2  # 4 restantes: hojas de 3 y 1
    assert sum(1 for s in prs.slides for sh in s.shapes if sh.shape_type == 13) > 10


def test_salida_para_revision_visual():
    destino = os.environ.get("INNOVA_PPTX_SALIDA")
    if not destino:
        pytest.skip("solo con INNOVA_PPTX_SALIDA")

    async def go(db):
        await _con_fotos(db, 5)
        ctx = await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1), corte=date(2026, 11, 20))
        return server._innova_construir_pptx(ctx)

    Path(destino).write_bytes(_correr(go, dirac=_dirac()))
    Path(destino + ".vacio.pptx").write_bytes(_correr(lambda db: _vacio(db)))


async def _vacio(db):
    ctx = await server._innova_contexto("p1", PROYECTO, date(2026, 11, 1))
    return server._innova_construir_pptx(ctx)


def test_proyecto_se_crea_sin_contratista_ni_contrato_y_queda_marcado_como_pendiente():
    async def go(db):
        user = {"id": "u1", "role": server.ROLE_COORD, "name": "Coord", "email": "c@x.mx"}
        creado = await server.create_project(server.ProjectIn(name="Centro Escolar Metepec"), user)
        completo = await server.create_project(
            server.ProjectIn(name="Otro", constructora="ALFA", contract_number="C-1"), user)
        return creado, completo

    creado, completo = _correr(go)
    assert [d["clave"] for d in creado["datos_pendientes"]] == ["constructora", "contract_number"]
    assert creado["constructora"] == "" and creado["contract_number"] == ""
    assert completo["datos_pendientes"] == []
    assert server._datos_pendientes({"constructora": "  ", "contract_number": "C-2"})[0]["clave"] == "constructora"


def test_datos_de_contrato_guardan_correo_y_telefono_del_residente():
    dc = server._sanitize_datos_contrato(
        {"supervision": {"residente": "Ing. Ana", "correo": "ana@x.mx", "telefono": "55 1234 5678"}})
    assert dc["supervision"]["correo"] == "ana@x.mx" and dc["supervision"]["telefono"] == "55 1234 5678"


def _imagenes_pptx(blob: bytes):
    prs = Presentation(io.BytesIO(blob))
    return [[sh.image.blob for sh in s.shapes if sh.shape_type == 13] for s in prs.slides]


def test_marca_del_proyecto_decide_los_logos_del_informe():
    from PIL import Image

    def logo_portada(marca):
        async def go(db):
            ctx = await server._innova_contexto("p1", {**PROYECTO, "marca": marca}, date(2026, 11, 1))
            return server._innova_construir_pptx(ctx)
        blob = _correr(go)
        return {Image.open(io.BytesIO(b)).size for b in _imagenes_pptx(blob)[0]}

    assert (900, 176) in logo_portada("labdirac")        # logo blanco de LabDirac
    assert (900, 176) not in logo_portada("dirac")       # Dirac usa su propio logo, no el de LabDirac


def test_marca_se_guarda_se_valida_y_por_defecto_es_dirac():
    async def go(db):
        user = {"id": "u1", "role": server.ROLE_COORD, "name": "Coord", "email": "c@x.mx"}
        lab = await server.create_project(server.ProjectIn(name="Lab", marca="labdirac"), user)
        std = await server.create_project(server.ProjectIn(name="Std"), user)
        with pytest.raises(server.HTTPException):
            await server.create_project(server.ProjectIn(name="Mal", marca="otra"), user)
        return lab, std

    lab, std = _correr(go)
    assert lab["marca"] == "labdirac" and std["marca"] == "dirac"
    assert server.marca_de({}) == "dirac" and server.marca_de({"marca": "LabDirac"}) == "labdirac"


def test_logos_por_marca_son_distintos_y_validos():
    from PIL import Image
    tamanos = {(m, v): Image.open(io.BytesIO(server._logo_marca_bytes(m, v))).size
               for m in server.MARCAS for v in ("color", "blanco")}
    assert tamanos[("labdirac", "color")] == tamanos[("labdirac", "blanco")] == (900, 176)
    assert tamanos[("dirac", "color")] != tamanos[("labdirac", "color")]
    blanco = Image.open(io.BytesIO(server._logo_marca_bytes("dirac", "blanco"))).convert("RGBA")
    assert blanco.getpixel((2, 2))[3] == 0  # el fondo del logo Dirac queda transparente
