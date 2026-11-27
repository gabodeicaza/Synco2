"""Reporte diario a directivos: one page, avance solo de Dirac y envío por WhatsApp.

Mongo y Whapi van simulados."""
import asyncio
import os
import sys
from datetime import date, timedelta
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_reporte_dir")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

import server  # noqa: E402

HOY = date(2026, 11, 27)


def _datos(avance=None):
    dias = [HOY - timedelta(days=i) for i in range(13, -1, -1)]
    personal = [120, 125, None, 130, 128, 131, None, 135, 138, 130, 136, None, 140, 142]
    equipo = [20, 21, None, 22, 22, 23, None, 24, 25, 25, 24, None, 25, 23]
    return {
        "proyecto": "Proyecto de prueba", "fecha": HOY, "errores": [], "logo_b64": None, "marca": "dirac",
        "avance": avance, "calidad": {"fotos": [], "pruebas": [], "colados": [
            {"tipo": "Estructural", "lugar": "E1", "m3": 36.0, "ollas": 5, "dur_max": 90, "cumplimiento": "Sí", "observaciones": ""}]},
        "actividades": [], "pendientes": {"abiertos": 12, "resueltos_hoy": 2, "lista": []}, "clima": None,
        "cobertura": {"total": 10, "con_reporte": 7, "sin_reporte": ["Estación 8", "Estación 9", "Estación 10"]},
        "reportes_hoy": 9,
        "fuerza": {"personal": [("Fierrero", 12)], "equipo": [("Grúa", 2)], "dias": dias,
                   "serie_personal": personal, "serie_equipo": equipo, "posibles_dobles": ["Grúa"],
                   "supervision": {"total": 0, "asistieron": 0, "justificadas": 0, "faltas": 0, "sin_registro": 0}},
    }


_AVANCE = {"fuente": "Dirac", "resumen": "AVANCE", "frentes": [], "semaforo": "amarillo", "alertas": [], "spi": 0.93,
           "real_pct": 41.2, "prog_pct": 44.0,
           "curva": {"etiquetas": ["sep 26", "oct 26", "nov 26", "dic 26"], "corte": 2,
                     "series": [("Programado", "#1F3864", [10.0, 25.0, 44.0, 60.0]),
                                ("Real (estimaciones)", "#C55A11", [9.0, 22.0, 41.2])]}}


def test_sin_dirac_no_hay_avance_aunque_exista_plan_propio(monkeypatch):
    async def sin_dirac(*a, **k):
        return None

    async def no_debe_usarse(*a, **k):
        raise AssertionError("el avance no puede salir del plan de SynCo")

    monkeypatch.setattr(server, "_dirac_supervision", sin_dirac)
    monkeypatch.setattr(server, "_curva_s_por_mes", no_debe_usarse)
    av = asyncio.run(server._reporte_dir_avance("p", {}, HOY))
    assert av["curva"] is None and av["resumen"] is None and av["real_pct"] is None
    titulos = [t for t, _v, _n in server._reporte_dir_indicadores(_datos(av))]
    assert not any("Avance" in t for t in titulos)


def test_variacion_ignora_dias_sin_dato():
    assert server._reporte_dir_variacion([100, None, 100, None, 110]) == pytest.approx(10.0)
    assert server._reporte_dir_variacion([100, 110, None]) is None
    assert server._reporte_dir_variacion([None, 50]) is None


def test_curva_suave_no_inventa_picos():
    ys = [10, 10, 40, 41, 5, 6]
    m = server._reporte_dir_pendientes(ys)
    for i in range(len(ys) - 1):
        p0, p1, p2, p3 = ys[i], ys[i] + m[i] / 3, ys[i + 1] - m[i + 1] / 3, ys[i + 1]
        for k in range(21):
            u = k / 20
            y = (1 - u) ** 3 * p0 + 3 * (1 - u) ** 2 * u * p1 + 3 * (1 - u) * u ** 2 * p2 + u ** 3 * p3
            assert min(p0, p3) - 1e-9 <= y <= max(p0, p3) + 1e-9


def test_indicador_sin_dato_hoy_no_es_cero():
    d = _datos()
    d["fuerza"]["serie_personal"][-1] = None
    cifras = {t: (v, n) for t, v, n in server._reporte_dir_indicadores(d)}
    assert cifras["Personal en obra"] == ("—", "sin dato hoy")
    assert cifras["Frentes con reporte"][0] == "7 de 10"


def test_cobertura_sube_hasta_el_frente():
    nodos = {
        "t": {"id": "t", "depth": 0, "name": "Tramo"},
        "e1": {"id": "e1", "depth": 1, "name": "E1", "parent_id": "t", "order": 1},
        "e2": {"id": "e2", "depth": 1, "name": "E2", "parent_id": "t", "order": 2},
        "p": {"id": "p", "depth": 2, "name": "Poste", "parent_id": "e1"},
    }
    c = server._reporte_dir_cobertura(nodos, ["p", "p", "t", "no-existe"])
    assert c == {"total": 2, "con_reporte": 1, "sin_reporte": ["E2"]}


@pytest.mark.parametrize("avance", [_AVANCE, None])
def test_la_pagina_1_cabe_en_una_hoja(avance):
    import pymupdf

    doc = pymupdf.open(stream=server._reporte_dir_pdf(_datos(avance)), filetype="pdf")
    p1, p2 = doc[0].get_text(), doc[1].get_text()
    assert "Personal en obra" in p1 and "Generado el" in p1
    assert "1. AVANCE DEL PROYECTO" in p2 and "1. AVANCE DEL PROYECTO" not in p1
    assert ("Curva S" in p1.title() or "CURVA S" in p1) == bool(avance)


def test_destinos_whatsapp():
    assert server._reporte_dir_destino_whatsapp("+52 1 55 1234-5678") == "5215512345678"
    assert server._reporte_dir_destino_whatsapp("120363430765044545@g.us") == "120363430765044545@g.us"
    for malo in ("5512345678", "hola", "123@c.us"):
        with pytest.raises(ValueError):
            server._reporte_dir_destino_whatsapp(malo)


class _Resp:
    def __init__(self, status):
        self.status_code = status


class _Client:
    llamadas: list = []

    def __init__(self, *a, **k):
        pass

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def post(self, url, headers=None, json=None):
        _Client.llamadas.append((url, json))
        return _Resp(400 if json["to"].startswith("999") else 200)


def test_envio_por_whatsapp_manda_documento_y_reporta_fallidos(monkeypatch):
    _Client.llamadas = []

    async def datos(*a, **k):
        return _datos(_AVANCE)

    monkeypatch.setattr(server, "_reporte_dir_datos", datos)
    monkeypatch.setattr(server, "_reporte_dir_pdf", lambda d: b"%PDF-prueba")
    monkeypatch.setattr(server, "WHAPI_TOKEN", "token-falso")
    monkeypatch.setattr(server.httpx, "AsyncClient", _Client)
    cfg = {"whatsapp": ["5215512345678", "9990000000000"]}
    r = asyncio.run(server._reporte_dir_enviar("p", {"name": "Obra"}, cfg, HOY))
    assert (r["whatsapp_enviados"], r["whatsapp_fallidos"], r["enviados"]) == (1, ["9990000000000"], 0)
    url, body = _Client.llamadas[0]
    assert url.endswith("/messages/document")
    assert body["media"].startswith("data:application/pdf;name=Reporte-diario-")
    assert body["filename"].endswith(".pdf") and "Personal en obra: 142" in body["caption"]


def test_reintento_solo_a_quien_falto():
    cfg = {"correos": ["a@x.mx"], "whatsapp": ["521", "522"],
           "pendiente_envio": {"fecha": "2026-11-27", "correos": [], "whatsapp": ["522", "quitado"]}}
    r = server._reporte_dir_por_enviar(cfg, "2026-11-27")
    assert (r["correos"], r["whatsapp"]) == ([], ["522"])
    assert server._reporte_dir_por_enviar(cfg, "2026-11-28") is cfg
