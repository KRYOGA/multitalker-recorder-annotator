import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, Mock, patch
from urllib.error import HTTPError

import server
from schedule import Schedule, HTTPException


class ScheduleTests(IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.args = (self.root, "https://schedule.example", "x" * 32, "y" * 16)
        self.sync = Schedule(*self.args)
        self.row = dict(sessionId="r1", team="Blue", sessionNumber=2, version="1" * 64,
                        startTime="2026-01-01T00:00:00.000Z", participants=["A", "B"],
                        participantNames=["One", "Two"], durationMinutes=20, topicId="r1")
        self.day = "2026-01-01"
        self.sync.api = Mock(return_value={"sessions": [self.row]})
        self.selection = dict(day=self.day, key=self.args[-1], version=self.row["version"],
                              participants=["B", "A"])

    async def test_offline_and_access(self):
        await self.sync.sessions(self.day)
        self.sync.api.side_effect = OSError()
        self.assertTrue((await self.sync.sessions(self.day))["cached"])
        with self.assertRaises(HTTPException):
            await self.sync.sessions("2026-01-02")
        self.sync.api.side_effect = HTTPError("", 401, "", {}, None)
        with self.assertRaises(HTTPException):
            await self.sync.sessions(self.day)
        with self.assertRaises(HTTPException):
            self.sync.select({**self.selection, "key": ""}, ["one", "two"])
        with self.assertRaises(HTTPException):
            self.sync.select({**self.selection, "participants": ["A", "A"]}, ["one", "two"])

    async def test_record_and_resend_after_restart(self):
        await self.sync.sessions(self.day)
        hub = server.Hub()
        for label in ["spk2", "spk1", "center"]:
            hub.devices[label] = dict(label=label, ws=AsyncMock(), armed=True, sample_rate=16000, channels=1)
        with patch.object(server, "REC_DIR", self.root), patch.object(server.app.state, "schedule", self.sync):
            self.assertIsNone(await hub.start("", "B", "", selection=self.selection))
            sid = hub.session["meta"]["session_id"]
            await hub.stop()
            for label in hub.devices:
                hub.session["files"][label].write(bytes(640))
                await hub.device_finished(label, sid, 160, [])
        raw = (self.root / sid / "session.json").read_text()
        self.assertNotIn(self.args[-1], raw)
        self.assertNotIn(self.args[-2], raw)
        self.assertEqual(json.loads(raw)["devices"]["spk1"]["speaker_id"], "B")
        self.sync.queue(sid, "completed")
        self.sync.api.side_effect = OSError()
        await self.sync.flush()
        restored = Schedule(*self.args)
        restored.api = Mock(return_value={"id": "ok"})
        await restored.flush()
        await restored.flush()
        restored.api.assert_called_once()
        path, body = restored.api.call_args.args
        self.assertEqual(path, "/r1/result")
        self.assertEqual(set(body), {"startTime", "status", "recordingId", "durationSeconds", "version"})
        with self.assertRaises(HTTPException):
            restored.queue(sid, "retry")

    async def test_incomplete_and_conflict(self):
        self.sync.saved(dict(schedule=self.row, session_id="take", started_at_ms=0,
                             stopped_at_ms=None, closed_at_ms=3000, devices={}))
        with self.assertRaises(HTTPException):
            self.sync.queue("take", "completed")
        self.sync.queue("take", "retry")
        self.sync.api.side_effect = [HTTPError("", code, "", {}, None) for code in (425, 409)]
        for _ in range(3):
            await self.sync.flush()
        self.assertEqual(self.sync.api.call_count, 2)
        self.assertEqual(json.loads((self.sync.root / "take-take.json").read_text())["state"], "conflict")
