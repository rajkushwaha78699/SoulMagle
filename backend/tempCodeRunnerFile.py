# FastAPI WebSocket signaling + simple interest-based matching
import uvicorn
import uuid
import asyncio
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from typing import Dict, List

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # OK for local testing; lock this down in production
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# in-memory matching structures
waiting_by_interest: Dict[str, List[WebSocket]] = {}
peer_map: Dict[str, WebSocket] = {}        # client_id -> websocket
peer_info: Dict[WebSocket, dict] = {}      # websocket -> {id, interest, partner_id}
lock = asyncio.Lock()

async def send_json_safe(ws: WebSocket, data: dict):
    try:
        await ws.send_json(data)
    except:
        pass

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    client_id = str(uuid.uuid4())
    peer_map[client_id] = ws
    peer_info[ws] = {"id": client_id, "interest": None, "partner_id": None}
    try:
        await send_json_safe(ws, {"type": "welcome", "id": client_id})
        while True:
            msg = await ws.receive_json()
            mtype = msg.get("type")
            if mtype == "set_interest":
                interest = (msg.get("interest") or "").strip().lower()
                peer_info[ws]["interest"] = interest
                await send_json_safe(ws, {"type": "interest_set", "interest": interest})
            elif mtype == "find":
                interest = peer_info[ws].get("interest") or ""
                await try_match(ws, interest)
            elif mtype in ("offer", "answer", "ice"):
                partner_id = peer_info[ws].get("partner_id")
                if partner_id and partner_id in peer_map:
                    await send_json_safe(peer_map[partner_id], {"type": mtype, "from": peer_info[ws]["id"], "payload": msg.get("payload")})
            elif mtype == "chat":
                partner_id = peer_info[ws].get("partner_id")
                if partner_id and partner_id in peer_map:
                    await send_json_safe(peer_map[partner_id], {"type": "chat", "from": peer_info[ws]["id"], "text": msg.get("text")})
            elif mtype == "leave":
                await handle_leave(ws)
            elif mtype == "skip":
                await handle_skip(ws)
    except WebSocketDisconnect:
        await handle_disconnect(ws)
    except Exception:
        await handle_disconnect(ws)

async def try_match(ws: WebSocket, interest: str):
    async with lock:
        queue = waiting_by_interest.setdefault(interest, [])
        # clean closed websockets
        queue = [w for w in queue if not getattr(w, "client_state", None) and True or w.client_state.name != "CLOSED"]
        waiting_by_interest[interest] = queue
        if queue:
            partner_ws = queue.pop(0)
            waiting_by_interest[interest] = queue
            id_a = peer_info[ws]["id"]
            id_b = peer_info[partner_ws]["id"]
            peer_info[ws]["partner_id"] = id_b
            peer_info[partner_ws]["partner_id"] = id_a
            await send_json_safe(ws, {"type": "matched", "peer_id": id_b})
            await send_json_safe(partner_ws, {"type": "matched", "peer_id": id_a})
        else:
            queue.append(ws)
            waiting_by_interest[interest] = queue
            await send_json_safe(ws, {"type": "waiting"})

async def handle_leave(ws: WebSocket):
    partner_id = peer_info[ws].get("partner_id")
    if partner_id and partner_id in peer_map:
        partner_ws = peer_map[partner_id]
        peer_info[partner_ws]["partner_id"] = None
        await send_json_safe(partner_ws, {"type": "partner_left"})
    peer_info[ws]["partner_id"] = None

async def handle_skip(ws: WebSocket):
    await handle_leave(ws)
    interest = peer_info[ws].get("interest") or ""
    await try_match(ws, interest)

async def handle_disconnect(ws: WebSocket):
    info = peer_info.get(ws)
    if not info:
        return
    interest = info.get("interest") or ""
    async with lock:
        q = waiting_by_interest.get(interest, [])
        q = [w for w in q if w != ws]
        waiting_by_interest[interest] = q
    partner_id = info.get("partner_id")
    if partner_id and partner_id in peer_map:
        partner_ws = peer_map[partner_id]
        peer_info[partner_ws]["partner_id"] = None
        await send_json_safe(partner_ws, {"type": "partner_left"})
    cid = info.get("id")
    if cid in peer_map:
        del peer_map[cid]
    if ws in peer_info:
        del peer_info[ws]

@app.get("/")
def home():
    return {"status": "soulmagle backend ok"}

if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=False)
