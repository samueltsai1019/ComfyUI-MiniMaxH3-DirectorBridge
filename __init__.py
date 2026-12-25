"""Bridge nodes between MiniMax H3 Timeline Director and PrefixStream Clip Bin.

The goal is to keep Timeline Director's Material Planner, Drift-Control,
SelfLift two-pass sampling and Tela acceleration while making one planned
shot at a time usable with PrefixStream's Clip Bin Tree/Deck workflow.
"""

from .bridge_nodes import (
    NODE_CLASS_MAPPINGS as _BRIDGE_NODE_CLASS_MAPPINGS,
    NODE_DISPLAY_NAME_MAPPINGS as _BRIDGE_NODE_DISPLAY_NAME_MAPPINGS,
)
from .planner_nodes import (
    NODE_CLASS_MAPPINGS as _PLANNER_NODE_CLASS_MAPPINGS,
    NODE_DISPLAY_NAME_MAPPINGS as _PLANNER_NODE_DISPLAY_NAME_MAPPINGS,
)
from .project_routes import register_project_routes

try:
    register_project_routes()
except Exception:
    pass

NODE_CLASS_MAPPINGS = {
    **_BRIDGE_NODE_CLASS_MAPPINGS,
    **_PLANNER_NODE_CLASS_MAPPINGS,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    **_BRIDGE_NODE_DISPLAY_NAME_MAPPINGS,
    **_PLANNER_NODE_DISPLAY_NAME_MAPPINGS,
}

WEB_DIRECTORY = "./web"

__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
