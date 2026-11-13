"""Gráficas de avance de obra: el PROGRAMADO sale igual que en el tablero EVM, es decir, la
distribución mensual vigente del programa manda sobre las fechas del concepto (que pueden no existir)."""
import os
import sys
from datetime import date
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_avance_obra_dist")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from server import _avance_obra_resumen  # noqa: E402

CONCEPTO = {"id": "c1", "partida_id": "p1", "activo": True, "importe_total_editable": "1000000",
            "meta_cantidad": "10", "cantidad": "10", "precio_unitario": "100000"}
PARTIDAS = [{"id": "p1", "nombre": "P1", "orden": 1, "activo": True}]
REGISTROS = [{"concepto_id": "c1", "fecha": "2026-01-20", "importe_ganado_congelado": "100000"}]
DIST = {"meses": [
    {"fecha_inicio": "2026-01-01", "fecha_fin": "2026-01-31", "importe": "250000"},
    {"fecha_inicio": "2026-02-01", "fecha_fin": "2026-02-28", "importe": "250000"},
    {"fecha_inicio": "2026-03-01", "fecha_fin": "2026-03-31", "importe": "500000"},
]}


def test_sin_distribucion_ni_fechas_el_programado_es_cero():
    res = _avance_obra_resumen([CONCEPTO], PARTIDAS, REGISTROS, [], date(2026, 3, 1), date(2026, 3, 31))
    assert res["programado_pct"] == 0


def test_la_distribucion_mensual_da_el_programado_y_su_curva():
    res = _avance_obra_resumen([CONCEPTO], PARTIDAS, REGISTROS, [], date(2026, 3, 1), date(2026, 3, 31), {"c1": DIST})
    assert res["programado_pct"] == 100
    assert res["curva"]["meses"] == ["2026-01", "2026-02", "2026-03"]
    assert [float(v) for v in res["curva"]["pv"]] == [250000, 500000, 1000000]
