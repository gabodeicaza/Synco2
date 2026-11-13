#!/usr/bin/env python3
"""Migra las fotos de `reports.images` a la colección `report_photos`.

Pasos (cada uno se puede repetir sin riesgo; ninguno borra nada salvo `finalizar`):

  estado      Solo cuenta: reportes con fotos incrustadas, migrados, pendientes, tamaños.
  copiar      Copia las fotos a `report_photos` y marca `n_images` en cada reporte.
              NO toca las fotos incrustadas: la app sigue funcionando igual.
  verificar   Compara, reporte por reporte, lo incrustado contra lo copiado (cantidad y tamaño).
  finalizar   Quita `images` de los reportes ya verificados (aquí es donde baja el tamaño de la
              base). Exige --confirmo-respaldo: haz antes un respaldo de Mongo.

Uso (en el servidor, con el venv de la app):
  cd /opt/synco-backend
  sudo -u www-data ./venv/bin/python migrar_fotos.py estado
  sudo -u www-data ./venv/bin/python migrar_fotos.py copiar
  sudo -u www-data ./venv/bin/python migrar_fotos.py verificar
  sudo -u www-data ./venv/bin/python migrar_fotos.py finalizar --confirmo-respaldo

Lee MONGO_URL y DB_NAME del .env de la app (no imprime credenciales).
"""
from __future__ import annotations

import argparse
import sys
from typing import Dict, List

COLECCION = "report_photos"


def _tam(imgs: List[str]) -> int:
    return sum(len(i or "") for i in imgs)


def asegurar_indices(db) -> None:
    db[COLECCION].create_index([("report_id", 1), ("idx", 1)], unique=True)


def estado(db) -> Dict[str, int]:
    r = db.reports
    con_fotos = r.count_documents({"images.0": {"$exists": True}})
    migrados = r.count_documents({"images.0": {"$exists": True}, "n_images": {"$gt": 0}})
    sin_incrustar = r.count_documents({"n_images": {"$gt": 0}, "images.0": {"$exists": False}})
    return {
        "reportes_total": r.count_documents({}),
        "con_fotos_incrustadas": con_fotos,
        "ya_copiados_aun_incrustados": migrados,
        "pendientes_de_copiar": con_fotos - migrados,
        "ya_finalizados": sin_incrustar,
        "fotos_en_report_photos": db[COLECCION].count_documents({}),
    }


def copiar(db, limite: int = 0, log=print) -> Dict[str, int]:
    """Copia las fotos incrustadas de los reportes pendientes. Idempotente y segura frente
    a escrituras simultáneas: nunca pisa una foto que ya existe en `report_photos`."""
    asegurar_indices(db)
    q = {"images.0": {"$exists": True}, "$or": [{"n_images": {"$exists": False}}, {"n_images": 0}]}
    ids = [d["id"] for d in db.reports.find(q, {"_id": 0, "id": 1})]
    if limite:
        ids = ids[:limite]
    hechos = fotos = saltados = 0
    for n, rid in enumerate(ids, 1):
        doc = db.reports.find_one({"id": rid}, {"_id": 0, "id": 1, "images": 1})
        imgs = [im for im in ((doc or {}).get("images") or []) if im]
        if not imgs:
            saltados += 1
            continue
        for i, im in enumerate(imgs):
            db[COLECCION].update_one({"report_id": rid, "idx": i}, {"$setOnInsert": {"data": im}}, upsert=True)
        # Solo si el reporte sigue teniendo esas fotos incrustadas (no lo editaron entre tanto).
        res = db.reports.update_one({"id": rid, "images.0": {"$exists": True}}, {"$set": {"n_images": len(imgs)}})
        if res.modified_count or res.matched_count:
            hechos += 1
            fotos += len(imgs)
        else:
            saltados += 1
        if n % 25 == 0:
            log(f"  {n}/{len(ids)} reportes...")
    return {"reportes_copiados": hechos, "fotos_copiadas": fotos, "saltados": saltados}


def _comparar(db, doc: dict) -> bool:
    rid = doc["id"]
    inc = [im for im in (doc.get("images") or []) if im]
    fuera = [d["data"] for d in db[COLECCION].find({"report_id": rid}, {"_id": 0, "idx": 1, "data": 1}).sort("idx", 1)]
    return len(inc) == len(fuera) and all(a == b for a, b in zip(inc, fuera)) and doc.get("n_images") == len(inc)


def verificar(db, log=print) -> Dict[str, object]:
    q = {"images.0": {"$exists": True}, "n_images": {"$gt": 0}}
    ok, mal = 0, []
    for d in db.reports.find(q, {"_id": 0, "id": 1, "images": 1, "n_images": 1}):
        if _comparar(db, d):
            ok += 1
        else:
            mal.append(d["id"])
    for rid in mal[:20]:
        log(f"  DIFERENTE: {rid}")
    return {"verificados_ok": ok, "con_diferencias": len(mal), "ids_con_diferencias": mal}


def finalizar(db, log=print) -> Dict[str, int]:
    """Quita `images` solo de los reportes cuya copia coincide exactamente."""
    q = {"images.0": {"$exists": True}, "n_images": {"$gt": 0}}
    quitados = omitidos = 0
    bytes_liberados = 0
    for d in db.reports.find(q, {"_id": 0, "id": 1, "images": 1, "n_images": 1}):
        if not _comparar(db, d):
            omitidos += 1
            continue
        res = db.reports.update_one({"id": d["id"], "n_images": d["n_images"]}, {"$unset": {"images": ""}})
        if res.modified_count:
            quitados += 1
            bytes_liberados += _tam(d["images"])
    return {"reportes_finalizados": quitados, "omitidos_por_diferencia": omitidos,
            "mb_liberados_aprox": round(bytes_liberados / 1e6)}


def _conectar():
    import os
    from dotenv import dotenv_values
    from pymongo import MongoClient
    ruta = os.environ.get("APP_ENV_FILE") or os.path.join(os.path.dirname(os.path.abspath(__file__)), ".env")
    e = dotenv_values(ruta)
    return MongoClient(e["MONGO_URL"], serverSelectionTimeoutMS=8000)[e["DB_NAME"]]


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="Migración de fotos de reportes a report_photos")
    ap.add_argument("accion", choices=["estado", "copiar", "verificar", "finalizar"])
    ap.add_argument("--limite", type=int, default=0, help="(copiar) procesar solo N reportes, para probar")
    ap.add_argument("--confirmo-respaldo", action="store_true", help="(finalizar) confirmas que hiciste respaldo")
    a = ap.parse_args(argv)
    db = _conectar()
    if a.accion == "estado":
        res = estado(db)
    elif a.accion == "copiar":
        res = copiar(db, a.limite)
    elif a.accion == "verificar":
        res = verificar(db)
    else:
        if not a.confirmo_respaldo:
            print("Falta --confirmo-respaldo. Haz un respaldo de Mongo y vuelve a correr con esa bandera.")
            return 2
        res = finalizar(db)
    for k, v in res.items():
        if k != "ids_con_diferencias":
            print(f"{k}: {v}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
