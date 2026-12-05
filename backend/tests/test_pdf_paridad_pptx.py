"""El PDF imprime lo mismo que el PPTX: frentes sin actividad en su lugar del árbol, la hoja
"RECURSOS GENERALES DE LA OBRA", y — con turno nocturno configurado — la hoja nocturna
solo en las estaciones con reporte nocturno: en el diario antes de la diurna (como la
referencia), en el semanal PDF después y en el semanal PPTX dentro de la misma lámina."""
import asyncio
import io
import os
import sys
from datetime import datetime, timezone
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_pdf_paridad")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

import server  # noqa: E402

pytest.importorskip("mongomock_motor")
pymupdf = pytest.importorskip("pymupdf")

USER = {"id": "u1", "role": server.ROLE_COORD, "name": "Coord", "email": "c@x.mx"}
NODOS = [
    ("r1", "TRAMO I", None, 0, False, None),
    ("e1", "ESTACIÓN 1. UNIVERSIDAD", "r1", 1, True, None),
    ("e2", "ESTACIÓN 2. CANTERA", "r1", 1, True, None),
    ("e3", "ESTACIÓN 3. PERISUR", "r1", 1, True, None),
]


async def _sembrar(db, turno: bool, nocturno: bool = False):
    proj = {"id": "p1", "name": "Proyecto Demo", "color_institucional": "#003366",
            "modulos": {"reportes_diarios": {}, "reportes_semanales": {}, "reportes_mensuales": {}}}
    if turno:
        # Ventana que no cruza la medianoche: no recorre el rango del informe.
        proj.update({"turno_nocturno_inicio": "01:00", "turno_nocturno_fin": "05:00"})
    await db.projects.insert_one(proj)
    for i, (nid, name, parent, depth, leaf, tipo) in enumerate(NODOS):
        await db.location_nodes.insert_one({
            "id": nid, "project_id": "p1", "name": name, "parent_id": parent, "depth": depth, "order": i,
            "is_leaf": leaf, "measurement_type": "cadenamiento"})
    await db.areas.insert_one({"id": "a1", "project_id": "p1", "name": "OBRA CIVIL"})
    await db.reports.insert_one({
        "id": "r0", "project_id": "p1", "node_id": "e1", "area_id": "a1", "created_at": datetime.now(timezone.utc),
        "severidad": "importante", "actividades": "Armado de columna", "images": [], "personnel": ["3 Ayudante"],
        "equipment": [], "captured_by": "u1", "captured_by_name": "Ing",
        "node_path_names": ["TRAMO I", "ESTACIÓN 1. UNIVERSIDAD"], "title": "Armado",
        "measurement_value": {"cadenamiento": "1+000"},
    })
    if nocturno:
        base = await db.reports.find_one({"id": "r0"}, {"_id": 0})
        await db.reports.insert_one({**base, "id": "noche", "actividades": "Colado nocturno"})


def _exportar(tipo: str, turno: bool, nocturno: bool = False, informe: str = "semanal"):
    from mongomock_motor import AsyncMongoMockClient
    db = AsyncMongoMockClient()["t"]
    old = server.db
    server.db = db
    try:
        async def go():
            await _sembrar(db, turno, nocturno)
            fn = server.export_reports_pdf if tipo == "pdf" else server.export_reports_pptx
            extra = {"estructura_solo": False} if tipo == "pdf" else {}
            resp = await fn(pid="p1", period="week" if informe == "semanal" else "today", period_type=informe, area_id=None, scope=None, user=USER,
                            recuento_nivel=None, recuento_node_ids=None, recuento_sin_datos=None, **extra)
            return b"".join([c async for c in resp.body_iterator])
        data = asyncio.run(go())
    finally:
        server.db = old
    if tipo == "pdf":
        return [p.get_text() for p in pymupdf.open(stream=data, filetype="pdf")]
    from pptx import Presentation
    return ["\n".join(sh.text_frame.text for sh in s.shapes if sh.has_text_frame)
            for s in Presentation(io.BytesIO(data)).slides]


def _idx(paginas, *fragmentos):
    return [i for i, t in enumerate(paginas) if all(f in t for f in fragmentos)]


def test_pdf_imprime_frentes_sin_actividad_y_recursos_generales():
    pdf = _exportar("pdf", turno=False)
    (i1,) = _idx(pdf, "ESTACIÓN 1.", "UNIVERSIDAD", "ACCESO AL PREDIO")
    (i2,) = _idx(pdf, "ESTACIÓN 2.", "CANTERA", "ACCESO AL PREDIO", "Sin actividades")
    (i3,) = _idx(pdf, "ESTACIÓN 3.", "PERISUR", "ACCESO AL PREDIO", "Sin actividades")
    assert i1 < i2 < i3
    assert _idx(pdf, "FRENTE", "3 Personas", "Sin equipo", "ESTACIÓN", "TOTAL")


@pytest.mark.parametrize("tipo", ["pdf", "pptx"])
def test_sin_reporte_nocturno_no_hay_hojas_de_turno_nocturno(tipo):
    paginas = _exportar(tipo, turno=True)
    assert not _idx(paginas, "TURNO NOCTURNO"), tipo


def _separar_por_id(monkeypatch):
    # El turno se decide por el id del reporte: la prueba no depende de la hora.
    def separar(reports_by_node, project):
        dia, noche = {}, {}
        for nid, reps in reports_by_node.items():
            for r in reps:
                (noche if r["id"] == "noche" else dia).setdefault(nid, []).append(r)
        return dia, noche

    monkeypatch.setattr(server, "separar_reportes_por_turno", separar)


def test_semanal_pdf_el_nocturno_va_despues_del_matutino(monkeypatch):
    _separar_por_id(monkeypatch)
    paginas = _exportar("pdf", turno=True, nocturno=True)
    noche = _idx(paginas, "ACCESO AL PREDIO", "TURNO NOCTURNO")
    assert len(noche) == 1 and "ESTACIÓN 1." in paginas[noche[0]], noche
    dia = [i for i in _idx(paginas, "ESTACIÓN 1.", "ACCESO AL PREDIO") if i not in noche]
    assert dia == [noche[0] - 1], (dia, noche)


@pytest.mark.parametrize("tipo", ["pdf", "pptx"])
def test_diario_el_nocturno_va_antes_del_diurno(tipo, monkeypatch):
    _separar_por_id(monkeypatch)
    paginas = _exportar(tipo, turno=True, nocturno=True, informe="diario")
    hojas = _idx(paginas, "ESTACIÓN 1.", "ACCESO AL PREDIO")
    assert len(hojas) == 2, (tipo, hojas)
    primera, segunda = (paginas[i] for i in hojas)
    assert "Colado nocturno" in primera and "NOCTURNO" in primera, primera
    assert "Armado de columna" in segunda and "Colado nocturno" not in segunda, segunda
    if tipo == "pptx":
        assert "NOCTURNO (" in primera and "DIURNO" in segunda


def test_semanal_pptx_junta_los_dos_turnos_en_una_lamina(monkeypatch):
    _separar_por_id(monkeypatch)
    laminas = _exportar("pptx", turno=True, nocturno=True)
    (i,) = _idx(laminas, "ESTACIÓN 1.", "ACCESO AL PREDIO")
    assert "ACTIVIDADES DIURNAS:" in laminas[i] and "ACTIVIDADES NOCTURNAS:" in laminas[i]
    assert not _idx(laminas, "TURNO NOCTURNO")
