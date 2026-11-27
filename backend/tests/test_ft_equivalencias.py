"""Equivalencias de equipo: dos nombres confirmados suman en una sola fila; las sugerencias no mezclan unidades."""
import asyncio

from test_ft_dobles import Cursor, _cargar_con, _rep

IGUALES = [
    ("Camión volteo", "Camión de volteo"),
    ("Dobladora de varilla mod P54 EVO 3 PHASE", "Dobladora de varilla Mod P54 EVO"),
    ("Cortadora de varilla modelo: C54 EVO 3 PHASE.", "Cortadora de varillas C54 EVO 3"),
    ("Compresor atlas copco XAS88", "Compresorr ATLAS COPCO XAS88 INACTIVO"),
    ("Grúa grove RT 875E. 68 Ton.", "Grúa Pluma Grove RT 875 E"),
    ("Grúa hiab CH-216", "Grúa HIAB Fotón CH-216"),
    ("Retroexcavadora 420F2IT RE-428", "Retroexcavadora RE-428"),
    ("Piloteadora de orugas marca XCMG Serie XR168E PP-103", "Piloteadora de orugas XCMG XR168E. PP-103"),
    ("Excavadora Develon DX 210 WA Ex-316", "Retroexcavadora Develon DX210WA EX-316"),
]
DISTINTOS = [
    ("Perforadora para sondeos Long Year 34", "Perforadora para sondeos Long Year 38"),
    ("Piloteadora XCMG XR168E PP-105", "piloteadora XCMG XR168E PP-108"),
    ("Retroexcavadora RE-428", "Retroexcavadora RE-429"),
    ("Grúa Hiab CH-215", "Grúa hiab CH-216"),
    ("Cortadora de varilla eléctrica SIMPEDIL 220V-60Hz", "Dobladora de varilla eléctrica SIMPEDIL 220V-60Hz."),
]


def test_sugerencias():
    ns = _cargar_con(None)
    for a, b in IGUALES:
        assert ns["_ft_sugerencias"]([a, b], []), (a, b)
    for a, b in DISTINTOS:
        assert not ns["_ft_sugerencias"]([a, b], []), (a, b)
    a, b = IGUALES[0]
    assert not ns["_ft_sugerencias"]([a, b], [[b, a]])


def test_unificados_suman_en_una_fila():
    class DB:
        class projects:
            @staticmethod
            async def find_one(*a, **k):
                return {"categorias_equipo": ["Camión volteo", "Camión de volteo", "Compresor XAS88"],
                        "equipo_alias": [{"alias": "Camión de volteo", "oficial": "Camión volteo"},
                                         {"alias": "Compresorr XAS88 (viejo)", "oficial": "Compresor XAS88"}]}

        reports = Cursor([_rep("r1", "a", ["1 Camión volteo"]),
                          _rep("r2", "b", ["2 Camión de volteo ::  ::  ::", "1 Compresorr XAS88 (viejo)"])])
        fuerza_trabajo_manual = Cursor([
            {"mes": "2026-11", "categoria": "maquinaria", "nombre": "Camión volteo", "dias": {"2": 4}},
            {"mes": "2026-11", "categoria": "maquinaria", "nombre": "Camión de volteo", "dias": {"2": 1}},
        ])

    DB.reports.find = lambda *a, **k: Cursor(DB.reports.docs)
    DB.fuerza_trabajo_manual.find = lambda *a, **k: Cursor(DB.fuerza_trabajo_manual.docs)
    origen = {}
    m = asyncio.run(_cargar_con(DB)["_ft_matriz_mensual"]("p", 2026, 11, origen))["maquinaria"]
    assert m == {"Camión volteo": {10: 3, 2: 5}, "Compresor XAS88": {10: 1}}
    assert len(origen[("Camión volteo", 10)]) == 2  # dos reportes: sale en rojo
