"""Maquinaria del Excel de Fuerza de Trabajo: lo elegido del menú (empaquetado) sí debe contar."""
import ast
import re
from pathlib import Path

SRC = (Path(__file__).resolve().parents[1] / "server.py").read_text(encoding="utf-8")
FUNCS = {"_ft_norm", "_ft_key", "_ft_limpia_nombre", "_ft_nombre_reportado", "_equipo_texto", "_equipo_catalogo"}
NS = {"re": re, "Any": object}
exec(compile(ast.Module(body=[n for n in ast.parse(SRC).body if getattr(n, "name", None) in FUNCS],
                        type_ignores=[]), "server.py", "exec"), NS)


def _cruce(reportado, lista):
    catalogo = {NS["_ft_key"](n): n for n in lista}
    return catalogo.get(NS["_ft_key"](NS["_ft_nombre_reportado"](reportado, catalogo)))


def test_empaquetado_cruza_por_nombre():
    for desc in ("Roscadora ::  ::  ::", "Roscadora :: RIDGID :: 535a :: A1", "Roscadora ::  ::  :: ::", "Roscadora (S2)"):
        assert _cruce(desc, ["Roscadora"]) == "Roscadora"


def test_nombre_oficial_con_parentesis():
    lista = ["Camioneta Pick Up F450(LE59586)"]
    assert _cruce("Camioneta Pick Up F450(LE59586) ::  ::  ::", lista) == lista[0]
    assert _cruce(lista[0], lista) == lista[0]


def test_fuera_de_lista_no_cruza():
    assert _cruce("Dron ::  ::  ::", ["Roscadora"]) is None


def test_sin_separadores_y_sigue_cruzando():
    texto, catalogo = NS["_equipo_texto"], NS["_equipo_catalogo"]
    assert texto("2 Roscadora ::  ::  ::") == "2 Roscadora"
    assert texto("1 Roscadora :: RIDGID ::  :: A1") == "1 Roscadora · RIDGID · A1"
    assert _cruce("Roscadora · RIDGID · A1", ["Roscadora"]) == "Roscadora"
    assert catalogo("Roscadora ::  ::  :: ") == "Roscadora"
    assert catalogo("Roscadora ::  ::  :: A1") == "Roscadora ::  ::  :: A1"
