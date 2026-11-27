"""Excel de Fuerza de Trabajo: en rojo solo lo sumado de 2 o más reportes del mismo día."""
import ast
import asyncio
import calendar
import difflib
import io
import re
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import openpyxl

SRC = (Path(__file__).resolve().parents[1] / "server.py").read_text(encoding="utf-8")
FUNCS = {"_ft_norm", "_ft_key", "_ft_limpia_nombre", "_ft_nombre_reportado", "_ft_matriz_mensual",
         "_ft_posibles_dobles", "_ft_xlsx", "_parse_qty_desc", "_ft_parse_mes", "_ft_parse_hoja_xlsx",
         "_ft_parse_materiales_xlsx", "ft_importar_xlsx", "_ft_mapa_alias", "_ft_oficial", "_ft_parecido",
         "_ft_sugerencias"}
VARS = {"_FT_PALABRAS_VACIAS", "_QTY_DESC_RE", "_FT_CAT_PERSONAL", "_FT_CAT_MAQUINARIA", "_FT_PLANTILLA_B64"}


class Cursor:
    def __init__(self, docs):
        self.docs = docs

    def limit(self, n):
        return self

    async def to_list(self, length=None):
        return self.docs

    async def __aiter__(self):
        for d in self.docs:
            yield d


class Coleccion(Cursor):
    async def find_one(self, *a, **k):
        return self.docs[0]

    def find(self, *a, **k):
        return Cursor(self.docs)


async def _sin_revisar(*a, **k):
    return None


def _cargar(reportes):
    class DB:
        projects = Coleccion([{"categorias_equipo": ["Roscadora ::  ::  :: ", "Esmeril"]}])
        reports = Coleccion(reportes)
        fuerza_trabajo_manual = Coleccion([])

    return _cargar_con(DB())


def _cargar_con(db, **extra):
    """Ejecuta solo las funciones de Fuerza de Trabajo de server.py contra una base falsa."""
    nada = lambda *a, **k: None
    ns = dict(re=re, difflib=difflib, io=io, calendar=calendar, date=date, datetime=datetime, timezone=timezone,
              Optional=Optional, MX_TZ=timezone(timedelta(hours=-6)), db=db, HTTPException=Exception,
              File=nada, Depends=nada, require_role=nada, UploadFile=object, ROLE_COORD="c", ROLE_SUB="s",
              ensure_project_access=_sin_revisar, _FT_CAT_MATERIAL=[], **extra)
    nodos = [n for n in ast.parse(SRC).body
             if getattr(n, "name", None) in FUNCS
             or (isinstance(n, ast.Assign) and getattr(n.targets[0], "id", "") in VARS)]
    for n in nodos:
        if hasattr(n, "decorator_list"):
            n.decorator_list = []
    exec(compile(ast.Module(body=nodos, type_ignores=[]), "server.py", "exec"), ns)
    return ns


def _rep(rid, nodo, equipo, dia=10):
    return {"id": rid, "node_id": nodo, "captured_by_name": "Ana", "personnel": ["2 Cabo"],
            "equipment": equipo, "created_at": datetime(2026, 11, dia, 18, tzinfo=timezone.utc)}


def test_solo_marca_lo_sumado_de_varios_reportes():
    ns = _cargar([_rep("r1", "a", ["1 Roscadora ::  ::  ::", "3 Esmeril"]),
                  _rep("r2", "b", ["1 Roscadora"]),
                  _rep("r3", "a", ["1 Roscadora"], dia=11)])
    origen = {}
    matriz = asyncio.run(ns["_ft_matriz_mensual"]("p", 2026, 11, origen))
    dobles = ns["_ft_posibles_dobles"](origen, {"a": "Frente A", "b": "Frente B"})
    assert list(dobles) == [("Roscadora", 10)]
    assert "1 en Frente A (Ana)" in dobles[("Roscadora", 10)]
    assert "1 en Frente B (Ana)" in dobles[("Roscadora", 10)]

    wb = openpyxl.load_workbook(io.BytesIO(ns["_ft_xlsx"](2026, 11, matriz, [], dobles)))
    ws = wb["tabla maquinaria"]
    fila = {ws.cell(r, 4).value: r for r in range(5, ws.max_row + 1)}
    marcada = ws.cell(fila["Roscadora"], 14)  # columna del día 10
    assert marcada.value == 2 and marcada.fill.fgColor.rgb == "FFFFC7CE" and marcada.comment
    for nombre, col in (("Roscadora", 15), ("Esmeril", 14)):
        assert ws.cell(fila[nombre], col).comment is None
        assert ws.cell(fila[nombre], col).fill.fgColor.rgb != "FFFFC7CE"
    assert not list(wb["tabla maquinaria"].conditional_formatting)
    assert not list(wb["tabla PERSONAL"].conditional_formatting)
