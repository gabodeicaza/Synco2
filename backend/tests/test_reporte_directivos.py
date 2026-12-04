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


def _dirac(n_frentes=3, n_conceptos=2):
    def concepto(i, j):
        return {"descripcion": f"Concepto {i}.{j} con una descripción larga para probar el recorte del texto",
                "fecha_inicio": "2026-08-01", "fecha_fin": "2026-10-31" if j == 1 else "2027-02-28",
                "pu": "100", "cantidad": "1000", "estado_ejecucion": {"estatus": "en_ejecucion", "dias_atraso": 27 if j == 1 else 0},
                "avance_fisico": {"registros": [{"fecha_hora": "2026-09-15", "cantidad_confirmada": 400},
                                                {"fecha_hora": "2026-11-20", "cantidad_confirmada": 200}]}}

    imp = 100000 * n_conceptos
    total = imp * n_frentes
    return {
        "contrato": {"id_contrato": "C-001", "contratista": "Constructora de Prueba SA de CV", "importe": str(total),
                     "anticipo": str(total // 10), "fecha_inicio": "2026-08-01", "fecha_final": "2027-02-28"},
        "totales": {"importe": str(total), "importe_ejecutado": str(total * 6 // 10),
                    "porcentaje_avance_fisico": 60, "porcentaje_avance_financiero": 45},
        "avance_programado_del_contrato": [{"fecha": f, "importe": str(total // 5)}
                                           for f in ("2026-08-31", "2026-09-30", "2026-10-31", "2026-11-30", "2026-12-31")],
        "estimaciones": [
            {"numero_estimacion": 1, "importe": "100000", "alcance_liquido": "90000", "fecha_fin": "2026-09-30", "estatus": "Pagada", "pagado": True},
            {"numero_estimacion": 2, "importe": "50000", "alcance_liquido": "45000", "fecha_fin": "2026-10-31", "estatus": "Sin autorizar", "pagado": False},
            {"numero_estimacion": 3, "importe": "70000", "fecha_fin": "2026-12-31", "estatus": "Autorizada", "pagado": False}],
        "frentes": [{"frente": i, "descripcion": f"Frente {i}",
                     "totales": {"importe": str(imp), "importe_ejecutado": str(imp * 6 // 10),
                                 "porcentaje_avance_fisico": 60, "porcentaje_avance_financiero": 45},
                     "conceptos": [concepto(i, j) for j in range(1, n_conceptos + 1)]} for i in range(1, n_frentes + 1)],
    }


def test_semaforo_igual_que_la_leyenda_del_one_page():
    fin, corte = date(2026, 12, 31), HOY
    assert server._op_estado(50, 50, fin, corte) == "tiempo"
    assert server._op_estado(51, 50, fin, corte) == "adecuado"
    assert server._op_estado(55, 50, fin, corte) == "inquietante"
    assert server._op_estado(56, 50, fin, corte) == "peligro"
    assert server._op_estado(0, 0, fin, corte) == "no_iniciada"
    assert server._op_estado(100, 98, date(2026, 8, 23), corte) == "peligro"  # vencida sin terminar
    assert server._op_estado(100, 100, date(2026, 8, 23), corte) == "tiempo"
    assert server._op_estado(None, 10, fin, corte) is None


def test_cronograma_desde_dirac():
    cr = server._op_cronograma(_dirac(), HOY)
    assert [f["num"] for f in cr["filas"]] == ["1", "1.1", "1.2", "2", "2.1", "2.2", "3", "3.1", "3.2"]
    k = cr["filas"][1]
    assert k["real"] == pytest.approx(60.0) and k["plan"] == 100.0 and k["estado"] == "peligro" and k["atraso"] == 27
    assert len(k["celdas"]) == server.ONEPAGE_MESES and k["celdas"][-1] == "peligro"
    assert k["celdas"][0] is None  # en diciembre de 2025 aún no iniciaba
    tarde = _dirac(1, 1)
    tarde["frentes"][0]["conceptos"][0].update(fecha_inicio="2026-11-02", avance_fisico={"registros": []},
                                               estado_ejecucion={"estatus": "pendiente"})
    assert server._op_cronograma(tarde, HOY)["filas"][1]["celdas"][0] is None  # mes previo a su inicio
    assert cr["total"]["plan"] == pytest.approx(60.0) and cr["total"]["real"] == pytest.approx(60.0)


def test_cronograma_sin_registros_no_inventa_historia():
    data = _dirac(1, 1)
    data["frentes"][0]["conceptos"][0]["avance_fisico"] = {"registros": []}
    data["frentes"][0]["conceptos"][0]["estado_ejecucion"]["estatus"] = "terminado"
    k = server._op_cronograma(data, HOY)["filas"][1]
    assert set(k["celdas"][:-1]) == {None} and k["celdas"][-1] == "tiempo"


def test_cronograma_grande_deja_los_frentes_y_los_conceptos_mas_atrasados():
    cr = server._op_cronograma(_dirac(8, 10), HOY)
    assert len(cr["filas"]) == server.ONEPAGE_MAX_FILAS and sum(f["nivel"] == 0 for f in cr["filas"]) == 8
    assert cr["conceptos_omitidos"] == 80 - 20
    assert any(f["atraso"] == 27 for f in cr["filas"] if f["nivel"] == 1)


@pytest.mark.parametrize("programa", [
    [],
    [{"fecha": "2027-02-28", "importe": "0"}],
    [{"fecha": "2026-09-30", "importe": "1000"}],  # a medias
    [{"fecha": "2027-02-28", "importe": "200000"}],  # completo pero todo al final
])
def test_plan_del_frente_sale_de_sus_conceptos_si_el_programa_no_sirve(programa):
    data = _dirac(1, 2)
    data["frentes"][0]["avance_programado"] = programa
    frente, a, b = server._op_cronograma(data, HOY)["filas"]
    assert frente["plan"] == pytest.approx((a["plan"] + b["plan"]) / 2) and frente["plan"] > 50


def test_plan_del_frente_usa_su_programa_cuando_viene_completo():
    data = _dirac(1, 2)
    data["frentes"][0]["avance_programado"] = [{"fecha": "2026-10-31", "importe": "50000"},
                                               {"fecha": "2027-02-28", "importe": "150000"}]
    assert server._op_cronograma(data, HOY)["filas"][0]["plan"] == 25.0


def test_historial_por_mes():
    meses = server._op_meses(date(2026, 2, 10))
    assert (len(meses), meses[0], meses[-1]) == (12, date(2025, 3, 1), date(2026, 2, 1))
    celdas = server._op_cronograma(_dirac(), HOY)["filas"][1]["celdas"]
    assert celdas[:8] == [None] * 8 and celdas[8] == "peligro"  # inicia en agosto de 2026


def test_real_del_frente_es_lo_ejecutado_en_dinero_no_el_avance_fisico():
    data = _dirac(1, 2)
    data["frentes"][0]["totales"].update(importe_ejecutado="91420", porcentaje_avance_fisico=37.7)
    assert server._op_cronograma(data, HOY)["filas"][0]["real"] == pytest.approx(45.71)


def test_dinero_desde_dirac_ignora_estimaciones_posteriores():
    din = server._op_dinero(_dirac(), HOY)
    assert (din["estimaciones"], din["estimado"], din["pagado"], din["por_pagar"]) == (2, 150000, 100000, 50000)
    assert (din["sin_autorizar"], din["liquido_por_cobrar"]) == (50000, 45000)
    assert din["total"]["ejecutado"] == 360000 and din["sin_estimar"] == 210000
    assert server._op_dinero({"totales": {"importe": 0}}, HOY) is None


@pytest.mark.parametrize("frentes,conceptos", [(3, 2), (8, 10), (40, 3)])
def test_la_portada_one_page_cabe_en_una_hoja_horizontal(frentes, conceptos):
    import pymupdf

    d = _datos(_AVANCE)
    data = _dirac(frentes, conceptos)
    d["onepage"] = {"cronograma": server._op_cronograma(data, HOY), "dinero": server._op_dinero(data, HOY), "desactualizado": False}
    d["jornales"] = [None] + [700 + 10 * i for i in range(server.ONEPAGE_MESES - 1)]
    d["pendientes"] = {"abiertos": 20, "resueltos_hoy": 0, "lista": [{"titulo": "Liberar frente " * 12, "contrato": "obra"}] * 8}
    d["avance"] = {**_AVANCE, "alertas": [{"nivel": "rojo", "texto": "Concepto con atraso " * 10}] * 6}
    doc = pymupdf.open(stream=server._reporte_dir_pdf(d), filetype="pdf")
    p1 = doc[0].get_text()
    assert doc[0].rect.width > doc[0].rect.height and doc[1].rect.width < doc[1].rect.height
    for texto in ("CRONOGRAMA POR MES", "DINERO POR FRENTE", "RESUMEN FINANCIERO", "Contrato de supervisión", "RESTRICCIONES", "Generado el"):
        assert texto in p1
    assert "1. AVANCE DEL PROYECTO" in doc[1].get_text()


@pytest.mark.parametrize("n_puestos,n_equipos", [(24, 15), (150, 3), (0, 90)])
def test_personal_y_equipo_salen_completos_aunque_ocupen_varias_paginas(n_puestos, n_equipos):
    import pymupdf

    d = _datos(_AVANCE)
    d["fuerza"]["personal"] = [(f"Puesto-{i:03d}", 1) for i in range(n_puestos)]
    d["fuerza"]["equipo"] = [(f"Equipo-{i:03d}", 2) for i in range(n_equipos)]
    doc = pymupdf.open(stream=server._reporte_dir_pdf(d), filetype="pdf")
    texto = "".join(p.get_text() for p in doc)
    assert all(f"Puesto-{i:03d}" in texto for i in range(n_puestos))
    assert all(f"Equipo-{i:03d}" in texto for i in range(n_equipos))
    assert "…y " not in "".join(p.get_text() for p in list(doc)[1:])


def test_actividades_solo_los_resumenes_de_la_ia():
    import pymupdf

    items = [
        {"ia_resumen": True, "area_name": "Calidad", "texto": "Estación 1: Cimbrado de trabe\nColado de muros"},
        {"ia_resumen": False, "area_name": "Obra Civil", "node_name": "Estación 2", "texto": "Actividad suelta del reporte"},
        {"ia_resumen": True, "area_name": "Calidad", "texto": "Resumen editado sin ubicación"},
    ]
    acts = server._reporte_dir_actividades(items)
    assert acts == [{"frente": "Calidad", "ubicacion": "Estación 1", "vinetas": ["Cimbrado de trabe", "Colado de muros"]},
                    {"frente": "Calidad", "ubicacion": "", "vinetas": ["Resumen editado sin ubicación"]}]
    d = _datos(_AVANCE)
    d["actividades"] = acts
    texto = "".join(p.get_text() for p in pymupdf.open(stream=server._reporte_dir_pdf(d), filetype="pdf"))
    assert "• Colado de muros" in texto and "Actividad suelta" not in texto and texto.count("CALIDAD\n") == 1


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
