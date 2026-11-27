#!/usr/bin/env python3
"""Pasa a la trazabilidad de concreto los reportes "Calidad - Colados" de un día
que se enviaron ANTES de que el servidor lo hiciera solo.

Sin --aplicar solo muestra lo que haría. Se puede repetir: un reporte que ya pasó
no se vuelve a sumar. No borra ni modifica reportes.

Uso (en el servidor, con el venv de la app):
  cd /opt/synco-backend
  sudo -u www-data ./venv/bin/python pasar_colados.py              # vista previa de hoy
  sudo -u www-data ./venv/bin/python pasar_colados.py --aplicar    # escribe
  (con --fecha AAAA-MM-DD para otro día)
"""
from __future__ import annotations

import argparse
import asyncio
from datetime import date, datetime, timedelta, timezone
from typing import List, Optional

import server


async def pasar(fecha: Optional[date], aplicar: bool) -> List[str]:
    """Recorre los reportes de colado del día `fecha` (None = hoy de cada proyecto)."""
    db = server.db
    lineas: List[str] = []
    plantillas = [t["id"] async for t in db.report_templates.find({"code": server.PLANTILLA_COLADOS}, {"id": 1})]
    total = 0.0
    async for proj in db.projects.find({"archived": {"$ne": True}},
                                       {"id": 1, "name": 1, "modulos": 1, "zona_horaria": 1}):
        dia = fecha or server.hoy_proyecto(proj)
        zona = server.zona_proyecto(proj)
        # Margen amplio en la consulta; el día exacto se decide en la zona del proyecto.
        centro = datetime(dia.year, dia.month, dia.day, tzinfo=timezone.utc)
        reportes = await db.reports.find(
            {"project_id": proj["id"], "template_id": {"$in": plantillas},
             "created_at": {"$gte": centro - timedelta(days=1), "$lt": centro + timedelta(days=3)}},
            {"images": 0},
        ).sort("created_at", 1).to_list(length=2000)
        delDia = []
        for r in reportes:
            creado = r["created_at"]
            if creado.tzinfo is None:
                creado = creado.replace(tzinfo=timezone.utc)
            if creado.astimezone(zona).date() == dia:
                delDia.append(r)
        if not delDia:
            continue
        lineas.append(f"== {proj.get('name') or proj['id']} · {dia.isoformat()} · {len(delDia)} reporte(s) de colado")
        # Colados capturados a mano ese día: pasar además los reportes los contaría dos veces.
        async for t in db.trazabilidad_concreto.find(
                {"project_id": proj["id"], "fecha": dia.isoformat(), "de_reportes": {"$ne": True}}):
            lineas.append(f"  OJO, ya capturado a mano: {t.get('ubicacion') or ''} {t.get('elemento') or ''} "
                          f"· {t.get('vol_total') or '0'} m³")
        try:
            server._ensure_modulo_activo(proj, "control_calidad")
            modulo = True
        except server.HTTPException:
            modulo = False
        for r in delDia:
            quien = r.get("captured_by_name") or ""
            ruta = " / ".join(r.get("node_path_names") or [])
            desc = f"  {ruta} · {r.get('title') or 'sin nombre'} · {quien}"
            olla = server._colado_olla(r.get("dynamic_data") or {})
            if await db.report_colados.find_one({"report_id": r["id"]}):
                estado = "ya había pasado"
            elif olla is None:
                estado = "NO pasa: sin volumen ni horarios"
            elif not modulo:
                estado = "NO pasa: Control de calidad no está activado"
            else:
                total += olla["volumen"]
                estado = f"{olla['volumen']:g} m³"
                if aplicar:
                    res = await server._colado_desde_reporte(r, {"id": r.get("captured_by"), "name": quien})
                    if not res or res["estado"] != "creado":
                        total -= olla["volumen"]
                        estado = f"FALLÓ: {(res or {}).get('motivo')}"
            lineas.append(f"{desc}: {estado}")
    verbo = "Pasaron" if aplicar else "Pasarían (vista previa, no se escribió nada)"
    lineas.append(f"{verbo}: {total:g} m³")
    return lineas


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--fecha", type=date.fromisoformat, help="AAAA-MM-DD (por omisión, hoy)")
    ap.add_argument("--aplicar", action="store_true", help="escribe en la base; sin esto solo muestra")
    args = ap.parse_args()
    print("\n".join(asyncio.run(pasar(args.fecha, args.aplicar))))


if __name__ == "__main__":
    main()
