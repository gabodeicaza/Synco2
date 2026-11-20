import os
import sys
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_programa_vigente")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import server  # noqa: E402


def _p(fecha, imp, aj, conv=0):
    return {"fecha": fecha, "importe": imp, "es_ajustado": aj, "num_convenio": conv}


def test_con_ajuste_solo_cuenta_el_juego_ajustado():
    d = {"avance_programado_del_contrato": [_p("2026-01-31", "50", False), _p("2026-02-28", "50", False),
                                           _p("2026-01-31", "40", True), _p("2026-02-28", "60", True)]}
    r = server._dirac_programa_vigente(d)["avance_programado_del_contrato"]
    assert sum(float(x["importe"]) for x in r) == 100
    assert all(x["es_ajustado"] for x in r)


def test_sin_ajuste_queda_igual_y_con_varios_convenios_el_ultimo():
    d = {"avance_programado_del_contrato": [_p("2026-01-31", "100", False)]}
    assert server._dirac_programa_vigente(d) is d
    d2 = {"avance_programado_del_contrato": [_p("a", "1", True, 1), _p("b", "2", True, 2)]}
    assert [x["importe"] for x in server._dirac_programa_vigente(d2)["avance_programado_del_contrato"]] == ["2"]
