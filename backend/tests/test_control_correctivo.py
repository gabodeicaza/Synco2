"""Control correctivo: desviación ya atendida, en verde y con su propio título."""
import os
import sys
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "synco_test_correctivo")
os.environ.setdefault("JWT_SECRET", "dummy_test_secret")

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from server import (_actividad_texto, _informe_bloque_de_reporte,  # noqa: E402
                    _normalize_actividades_items, _whatsapp_texto_reporte)

CORRECTIVO = {"texto": "Se colocó barandal", "gravedad": "rojo", "correctivo": True}


def test_correctivo_se_conserva_y_queda_en_verde():
    assert _normalize_actividades_items([CORRECTIVO]) == [
        {"texto": "Se colocó barandal", "gravedad": "verde", "correctivo": True}]


def test_sin_marca_no_cambia():
    item = _normalize_actividades_items([{"texto": "Arnés puesto", "correctivo": False}])[0]
    assert item == {"texto": "Arnés puesto", "gravedad": "verde"}
    assert _actividad_texto(item) == "Arnés puesto"


def test_titulo_en_whatsapp_e_informe_diario():
    rep = {"id": "r1", "actividades_items": [CORRECTIVO], "gravedad": "verde"}
    assert "🟢 Control correctivo: Se colocó barandal" in _whatsapp_texto_reporte(rep)
    bloque = _informe_bloque_de_reporte(rep)
    assert bloque["actividades"] == ["Control correctivo: Se colocó barandal"]
    assert bloque["estatus"] == "Control correctivo"
