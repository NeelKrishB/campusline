from collections import defaultdict
from fastapi import WebSocket


class ConnectionManager:
    """Tracks live WebSocket connections for forums and DM/group chats with instant user kick."""

    def __init__(self) -> None:
        # key: "forum:<id>" or "chat:<id>" -> list of (user_id, WebSocket)
        self._rooms: dict[str, list[tuple[str, WebSocket]]] = defaultdict(list)

    async def connect(self, room_key: str, user_id: str, websocket: WebSocket) -> None:
        await websocket.accept()
        self._rooms[room_key].append((user_id, websocket))

    def disconnect(self, room_key: str, websocket: WebSocket) -> None:
        conns = self._rooms.get(room_key, [])
        self._rooms[room_key] = [(uid, ws) for uid, ws in conns if ws is not websocket]
        if not self._rooms[room_key]:
            self._rooms.pop(room_key, None)

    async def broadcast(self, room_key: str, payload: dict) -> None:
        dead: list[WebSocket] = []
        for _, ws in list(self._rooms.get(room_key, [])):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(room_key, ws)

    async def kick_user(self, room_key: str, user_id: str, reason: str = "Access revoked") -> None:
        remaining: list[tuple[str, WebSocket]] = []
        for uid, ws in list(self._rooms.get(room_key, [])):
            if uid == user_id:
                try:
                    await ws.send_json({"type": "access_revoked", "reason": reason})
                    await ws.close(code=4003, reason=reason)
                except Exception:
                    pass
            else:
                remaining.append((uid, ws))
        if remaining:
            self._rooms[room_key] = remaining
        else:
            self._rooms.pop(room_key, None)


ws_manager = ConnectionManager()
