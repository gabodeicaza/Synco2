"""Formato de referencia del informe: operador junto a su equipo, rotación de la
foto de referencia del vuelo dron (diario/semanal/mensual) y tapial sobre ella."""
import asyncio
import base64
import io
import os
import sys
from datetime import date
from pathlib import Path

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "test")
os.environ.setdefault("JWT_SECRET", "x" * 40)

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import pytest  # noqa: E402

import server as s  # noqa: E402


def _filas(*nombres):
    return [{"desc": n, "qty": 1} for n in nombres]


def _pares(personal, maquinaria):
    return [(p and p["desc"], m and m["desc"])
            for p, m in s._alinear_operadores(_filas(*personal), _filas(*maquinaria))]


def test_cada_equipo_queda_en_el_renglon_de_su_operador():
    pares = _pares(
        ["Ayudante general", "Cabo de obra", "Op. Excavadora", "Operador de camión de volteo",
         "Operador de grúa Torre"],
        ["Camión volteo", "Retroexcavadora 420XE", "Excavadora EX-315", "Grúa torre"])
    assert ("Op. Excavadora", "Excavadora EX-315") in pares
    assert ("Operador de camión de volteo", "Camión volteo") in pares
    assert ("Operador de grúa Torre", "Grúa torre") in pares
    # la retroexcavadora no es de ese operador: ocupa un hueco, sin renglón extra
    assert ("Ayudante general", "Retroexcavadora 420XE") in pares
    assert len(pares) == 5


def test_equipo_parecido_va_con_el_operador_si_no_hay_otro():
    assert _pares(["Operador de excavadora"], ["Miniexcavadora"]) == [("Operador de excavadora", "Miniexcavadora")]


def test_alineacion_no_pierde_ni_duplica_filas():
    pares = _pares(["Operador de excavadora"], ["Excavadora A", "Excavadora B", "Planta de luz"])
    assert [m for _, m in pares if m] == ["Excavadora A", "Excavadora B", "Planta de luz"]
    assert [p for p, _ in pares if p] == ["Operador de excavadora"]
    assert _pares([], []) == []


FOTOS = [{"slot": "original", "fecha": "2026-11-20"}, {"slot": "actual", "fecha": "2026-11-27"},
         {"slot": "actual", "fecha": "2026-12-01"}, {"slot": "actual", "fecha": "2026-12-03"}]


def _sel(categoria, inicio, fin, fotos=FOTOS):
    ref, act = s._dron_seleccionar(fotos, categoria, date.fromisoformat(inicio), date.fromisoformat(fin))
    return ref and ref["fecha"], act and act["fecha"]


def test_diario_compara_contra_la_anterior():
    assert _sel("reportes_diarios", "2026-12-03", "2026-12-03") == ("2026-12-01", "2026-12-03")
    assert _sel("reportes_diarios", "2026-12-01", "2026-12-01") == ("2026-11-27", "2026-12-01")


def test_semanal_compara_contra_la_ultima_de_la_semana_pasada():
    assert _sel("reportes_semanales", "2026-11-30", "2026-12-06") == ("2026-11-27", "2026-12-03")


def test_mensual_compara_contra_la_ultima_del_mes_pasado():
    assert _sel("reportes_mensuales", "2026-12-01", "2026-12-31") == ("2026-11-27", "2026-12-03")


def test_con_una_sola_foto_o_ninguna():
    assert _sel("reportes_diarios", "2026-12-03", "2026-12-03", FOTOS[:1]) == ("2026-11-20", None)
    assert _sel("reportes_diarios", "2026-12-03", "2026-12-03", []) == (None, None)


def test_titulos_y_fechas():
    assert s._fecha_dron("2026-11-24") == "24-Nov-2026"
    assert s._titulo_frente_ref({"name": "Estación 1", "depth": 1}, 1, "Estación 1",
                                "Estación Universidad") == ["ESTACIÓN 1.", "UNIVERSIDAD"]
    assert s._monto_ref("1,194,020,524.75") == "$1,194,020,524.75"


def test_tapial_respeta_el_recorte_de_la_foto():
    (a, b) = s._tapial_en_caja([[0.5, 0.5], [0.0, 1.0]], 2.0, 1.0)  # imagen más ancha que la caja
    assert a == (0.5, 0.5) and b == (0.0, 1.0)
    ((x, y),) = s._tapial_en_caja([[0.375, 0.2]], 2.0, 1.0)
    assert x == pytest.approx(0.25) and y == pytest.approx(0.2)


def _jpg(color):
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (80, 60), color).save(buf, "JPEG")
    return base64.b64encode(buf.getvalue()).decode()


def test_al_subir_una_foto_la_anterior_queda_como_referencia():
    mongomock_motor = pytest.importorskip("mongomock_motor")
    db = mongomock_motor.AsyncMongoMockClient()["t"]
    old, s.db = s.db, db
    user = {"id": "u1", "role": s.ROLE_COORD, "name": "Coord", "email": "c@x.mx"}

    async def go():
        await db.projects.insert_one({"id": "p1", "name": "P",
                                      "modulos": {"reportes_diarios": {"fotos_lidar": True}}})
        # registro previo al historial, con una foto "actual" ya cargada
        await db.fotos_lidar.insert_one({"id": "f1", "project_id": "p1", "titulo": "E1", "orden": 0,
                                         "foto_actual": _jpg("red"), "foto_actual_fecha": "2026-12-01"})
        await s.set_foto_lidar_foto("p1", "f1", "actual", s.FotoLidarFotoIn(image=_jpg("blue"), fecha="2026-12-03"),
                                    user=user)
        (item,) = await s._fotos_dron_para_informe("p1", "reportes_diarios", date(2026, 12, 3), date(2026, 12, 3))
        assert (item["fecha_original"], item["fecha_actual"]) == ("2026-12-01", "2026-12-03")
        assert item["original"] and item["actual"] and item["original"] != item["actual"]
        # quitar la foto recién subida la saca también del historial
        await s.delete_foto_lidar_foto("p1", "f1", "actual", user=user)
        (item,) = await s._fotos_dron_para_informe("p1", "reportes_diarios", date(2026, 12, 3), date(2026, 12, 3))
        assert item["fecha_actual"] == "2026-12-01"
        await s.delete_foto_lidar("p1", "f1", user=user)
        assert await db.fotos_lidar_historial.count_documents({}) == 0

    try:
        asyncio.run(go())
    finally:
        s.db = old


def test_actividades_generales_un_solo_titulo_y_las_areas_como_vinetas():
    grupos = s._actividades_grupos_por_area([
        {"area": "SOCIAL", "bloques": [{"titulo": "", "lineas": ["Seguimiento al EIU"]}]},
        {"area": "OBRA CIVIL", "bloques": [{"titulo": "Estación 1", "lineas": ["Cimbra de muro."]}]},
        {"area": "Seguridad", "bloques": [{"titulo": "Estación 1", "lineas": ["Plática de seguridad."]},
                                          {"titulo": "Estación 2", "lineas": ["Sin actividad"]}]},
    ])
    assert [g["area"] for g in grupos] == ["OBRA CIVIL", "OBRA CIVIL"]
    assert grupos[1]["bloques"] == [{"titulo": "", "lineas": [
        s.ACT_SUBTITULO + "Supervisión:",
        "SEGURIDAD. Estación 1: Plática de seguridad.",
        "SOCIAL. Seguimiento al EIU.",
    ]}]
    assert s._actividades_grupos_por_area([]) == [{"area": "", "bloques": []}]


def test_parrafo_de_supervision_muy_largo_se_parte_sin_perder_texto():
    largo = "CALIDAD. " + " ".join(f"Verificación número {i}." for i in range(150))
    partes = s._partir_parrafo(largo)
    assert len(partes) > 2 and all(len(p) <= s._MAX_PARRAFO_SUPERVISION for p in partes)
    assert all(p.startswith("CALIDAD (continúa). ") for p in partes[1:])
    assert " ".join([partes[0]] + [p[len("CALIDAD (continúa). "):] for p in partes[1:]]) == largo


def test_el_orden_guardado_no_despega_resumen_ni_croquis_de_su_frente():
    claves = ["gd", "sub:e1", "lidar:e1", "rep:1", "sub:e2", "sub-noche:e2", "rep:2"]
    rangos = [{"key": k, "title": k, "start": i, "n": 1} for i, k in enumerate(claves)]
    cfg = s._sanitize_indice_config({"order": ["sub:e2", "rep:2", "lidar:e1", "sub:e1", "sub-noche:e2",
                                               "rep:1", "gd"]})
    plan = s._indice_plan(rangos, cfg, 1, 10, 10)
    assert [r["key"] for r in plan["ordered"]] == ["rep:2", "sub:e1", "lidar:e1", "rep:1", "sub:e2",
                                                  "sub-noche:e2", "gd"]


def test_semanal_la_fuerza_de_trabajo_no_se_suma_entre_dias():
    from datetime import datetime, timezone
    nodos = {"e1": {"id": "e1", "depth": 1, "parent_id": "r", "name": "Estación 1"}}
    reps = {"e1": [
        {"created_at": datetime(2026, 11, 23, 18, tzinfo=timezone.utc), "personnel": ["3 Oficial"], "equipment": []},
        {"created_at": datetime(2026, 11, 24, 18, tzinfo=timezone.utc), "personnel": ["5 Oficial"], "equipment": []},
        {"created_at": datetime(2026, 11, 24, 20, tzinfo=timezone.utc), "personnel": ["1 Oficial"], "equipment": []},
    ]}
    (fila,) = s._workforce_max_diario(reps, nodos, {})["e1"]["personal"]
    assert fila["qty"] == 6  # el día de más gente (5 + 1), no 9


def test_actividades_del_intertramo_van_bajo_su_poste():
    nodos = {"i": {"id": "i", "depth": 1, "name": "Intertramo 1-2"},
             "p2": {"id": "p2", "depth": 2, "parent_id": "i", "name": "S12"},
             "p1": {"id": "p1", "depth": 2, "parent_id": "i", "name": "Poste C2"}}
    items = [{"node_id": "p2", "texto": "Relleno de cabezal.\n- Colado de fuste."},
             {"node_id": "p1", "texto": "Descabece."}]
    assert s._lineas_por_poste(items, "i", nodos) == [
        s.ACT_SUBTITULO + "POSTE C2", "Descabece.",
        s.ACT_SUBTITULO + "POSTE S12", "Relleno de cabezal.", "Colado de fuste."]
    assert s._lineas_por_poste([], "i", nodos) == []


def test_actividades_particulares_lista_las_cinco_categorias_de_la_referencia():
    catalogo = [{"id": "a", "nombre": "ESTUDIOS Y ANÁLISIS"}, {"id": "b", "nombre": "CONSTRUCCIÓN DE OBRA CIVIL"}]
    filas = s._act_part_semanal_filas([{"categoria_id": "b", "texto": "Preliminares."}], catalogo)
    assert [c for c, _ in filas] == list(s._ACT_PART_SEMANAL_BASE)
    assert filas[0][1] == ["Preliminares."] and filas[1][1] == []
    con_estudios = s._act_part_semanal_filas([{"categoria_id": "a", "texto": "Topografía"}], catalogo)
    assert con_estudios[0] == ("ESTUDIOS Y ANÁLISIS", ["Topografía"])


def test_semaforo_usa_el_detalle_y_si_no_el_estatus_general():
    poste = {"estatus_pilas": "concluido", "estatus_cabezal": "en_proceso", "estatus_fuste": "cambio_trayectoria",
             "estatus_actividades": {"Cabezal::Excavación": "concluido"}}
    assert s._estatus_actividad_poste(poste, "Pilas", "Colado") == "concluido"
    assert s._estatus_actividad_poste(poste, "Cabezal", "Excavación") == "concluido"
    assert s._estatus_actividad_poste(poste, "Cabezal", "Relleno") == "sin_iniciar"
    assert s._estatus_actividad_poste(poste, "Fuste", "Colado") == "cambio_trayectoria"
    assert s._estatus_actividad_poste(poste, "Poste", "Montaje") == "sin_iniciar"


def test_etiqueta_del_turno_nocturno_es_el_dia_en_que_empezo():
    from datetime import datetime, timezone
    proy = {"turno_nocturno_inicio": "20:00", "turno_nocturno_fin": "06:00"}
    # 03-dic 02:00 en CDMX (08:00 UTC) pertenece a la noche del 02.
    assert s._etiqueta_noche([{"created_at": datetime(2026, 12, 3, 8, tzinfo=timezone.utc)}], proy) == "02DIC26"
    assert s._etiqueta_noche([], proy) == ""

