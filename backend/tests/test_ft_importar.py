"""Importar histórico A4.1: lo fuera de la lista sale ese mes y los materiales no pisan lo capturado."""
import asyncio
import io
import uuid

import openpyxl

from test_ft_dobles import Cursor, _cargar_con

LIBRO_MATERIAL = [
    ["ESTACIÓN ", None, "Descripción del insumo", "Unidad", "Total"],
    ["ESTACIÓN 1", None, "tepetate", "M3", 400],
    ["ESTACIÓN ", None, "Descripción del insumo", "Unidad", "Total"],
    ["ESTACIÓN 2", None, "polin", "pza", 175],
    [None, None, "triplay ", "pza", 50],
    [None, None, "chaflan", "pza", 0],
]


class Coleccion(Cursor):
    def _casa(self, d, q):
        return all(d.get(k) == v for k, v in q.items() if not isinstance(v, dict))

    async def find_one(self, *a, **k):
        return self.docs[0] if self.docs else None

    def find(self, q=None, *a, **k):
        return Cursor([d for d in self.docs if self._casa(d, q or {})])

    async def delete_many(self, q):
        self.docs = [d for d in self.docs if not self._casa(d, q)]

    async def insert_many(self, docs):
        self.docs += docs

    async def count_documents(self, q):
        return len(self.find(q).docs)


class Archivo:
    filename = "a41.xlsx"

    def __init__(self, data):
        self.data = data

    async def read(self):
        return self.data


def _libro():
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "tabla maquinaria"
    ws.append([None, None, None, "PROGRAMA DE MAQUINARIA"])
    ws.append([None, None, None, None, 1, 2])
    ws.append([None, None, None, "Andamio", 70, 70])
    ws.append([None, None, None, "Esmeril", 0, 0])
    wm = wb.create_sheet("tabla material")
    for fila in LIBRO_MATERIAL:
        wm.append([None, None, None] + fila)
    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def test_importa_historico_fuera_de_lista_y_materiales():
    class DB:
        projects = Coleccion([{"categorias_equipo": ["Roscadora ::  ::  :: "]}])
        reports = Coleccion([])
        fuerza_trabajo_manual = Coleccion([])
        materiales_ft = Coleccion([{"project_id": "p", "mes": "2026-10", "estacion": "ESTACIÓN 2",
                                    "insumo": "Polín", "unidad": "pza", "cantidad": 9}])

    db = DB()
    ns = _cargar_con(db, uuid=uuid, openpyxl=openpyxl)
    importar = ns["ft_importar_xlsx"]

    previa = asyncio.run(importar("p", "2026-10", True, Archivo(_libro()), {"id": "u"}))
    assert previa["resumen"]["maquinaria"]["fuera_de_lista"] == ["Andamio"]
    assert previa["resumen"]["material"] == {"filas": 2, "omitidos": ["ESTACIÓN 2: polin"]}
    assert not db.fuerza_trabajo_manual.docs and len(db.materiales_ft.docs) == 1

    for _ in range(2):  # reimportar no duplica
        asyncio.run(importar("p", "2026-10", False, Archivo(_libro()), {"id": "u"}))
    assert sorted((d["insumo"], d["cantidad"]) for d in db.materiales_ft.docs) == [
        ("Polín", 9), ("tepetate", 400), ("triplay", 50)]

    octubre = asyncio.run(ns["_ft_matriz_mensual"]("p", 2026, 10))["maquinaria"]
    assert octubre["Andamio"] == {1: 70, 2: 70} and "Roscadora" in octubre
    assert "Esmeril" not in octubre  # sin cantidades y fuera de la lista: no agrega fila
    noviembre = asyncio.run(ns["_ft_matriz_mensual"]("p", 2026, 11))["maquinaria"]
    assert list(noviembre) == ["Roscadora"]
