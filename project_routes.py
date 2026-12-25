"""Safe project-library deletion route for PrefixStream Clip Bin.

PrefixStream ships create/list/select but no delete-project API.  This route
is additive and only deletes a validated direct child under
``<output>/minimax_h3_bins``; the companion UI requires an explicit confirm
that includes the clip count before calling it.
"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil

LOGGER = logging.getLogger("H3ShotPlanner.Projects")
_ROUTES_REGISTERED = False


def _valid_project_name(name: str) -> bool:
    if not isinstance(name, str):
        return False
    if not name or name in {".", ".."} or name.startswith("."):
        return False
    # Match PrefixStream's project-folder character policy, but require the
    # caller to send the already-clean name instead of silently rewriting it.
    return all(ch.isalnum() or ch in ("_", "-", " ") for ch in name)


def delete_clip_bin_project(project_name: str) -> dict:
    import folder_paths

    name = str(project_name or "").strip()
    if not _valid_project_name(name):
        raise ValueError("Invalid project name")
    base = os.path.realpath(os.path.join(folder_paths.get_output_directory(), "minimax_h3_bins"))
    target = os.path.realpath(os.path.join(base, name))
    if os.path.dirname(target) != base or target == base:
        raise ValueError("Project path escapes Clip Bin directory")
    if os.path.islink(target):
        raise ValueError("Refusing to delete a linked project directory")
    if not os.path.isdir(target):
        raise FileNotFoundError(f"Project not found: {name}")
    shutil.rmtree(target)
    remaining = []
    if os.path.isdir(base):
        remaining = sorted(
            item
            for item in os.listdir(base)
            if os.path.isdir(os.path.join(base, item)) and not item.startswith(".")
        )
    default_project = "Default_Project" if "Default_Project" in remaining or not remaining else remaining[0]
    LOGGER.info("[H3 Shot Planner] deleted Clip Bin project %s; remaining=%s", name, remaining)
    return {
        "success": True,
        "deleted_project": name,
        "remaining_projects": remaining,
        "default_project": default_project,
    }


def register_project_routes() -> bool:
    global _ROUTES_REGISTERED
    if _ROUTES_REGISTERED:
        return True
    try:
        from aiohttp import web
        from server import PromptServer

        prompt_server = getattr(PromptServer, "instance", None)
        if prompt_server is None or not hasattr(prompt_server, "routes"):
            return False
        routes = prompt_server.routes

        @routes.post("/h3_shot_planner/clip_bin_projects/delete")
        async def handle_delete_clip_bin_project(request):
            try:
                body = await request.json()
                project = body.get("project", "")
                result = await asyncio.to_thread(delete_clip_bin_project, project)
                return web.json_response(result)
            except FileNotFoundError as exc:
                return web.json_response({"success": False, "error": str(exc)}, status=404)
            except (ValueError, TypeError) as exc:
                return web.json_response({"success": False, "error": str(exc)}, status=400)
            except Exception:
                LOGGER.exception("[H3 Shot Planner] delete project failed")
                return web.json_response({"success": False, "error": "Delete failed; see server log"}, status=500)

        _ROUTES_REGISTERED = True
        LOGGER.info("[H3 Shot Planner] Clip Bin project delete route registered")
        return True
    except Exception:
        LOGGER.exception("[H3 Shot Planner] failed to register project delete route")
        return False
