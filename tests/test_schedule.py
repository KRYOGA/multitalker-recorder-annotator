import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import IsolatedAsyncioTestCase
from unittest.mock import AsyncMock, Mock, patch
from urllib.error import HTTPError

import server
from schedule import Schedule, HTTPException


class ScheduleCase(IsolatedAsyncioTestCase):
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
                              participants=["B", "A"], labels=["spk1", "spk2"])

    def take(self, sid, state="review", stopped=1000, devices=None):
        meta = dict(schedule=self.row, session_id=sid, started_at_ms=0, stopped_at_ms=stopped,
                    closed_at_ms=2000, devices=devices or {"spk1": {"frames": 160}})
        (self.root / sid).mkdir(exist_ok=True)
        (self.root / sid / "session.json").write_text(json.dumps(meta))
        self.sync.saved(meta)
        path = self.sync.root / f"take-{sid}.json"
        if state != "review":
            item = json.loads(path.read_text())
            item["state"] = state
            path.write_text(json.dumps(item))
        return path


class ScheduleTests(ScheduleCase):
    async def record(self, hub, events=None):
        """Record one scheduled take with spk1, spk2 and center; return its session id."""
        for label in ["spk2", "spk1", "center"]:
            hub.devices[label] = dict(label=label, ws=AsyncMock(), armed=True, sample_rate=16000, channels=1)
        self.assertIsNone(await hub.start("", "B", "", selection=self.selection))
        sid = hub.session["meta"]["session_id"]
        await hub.stop()
        for label in list(hub.devices):
            hub.session["files"][label].write(bytes(640))
            await hub.device_finished(label, sid, 160, (events or {}).get(label, []))
        return sid

    async def test_offline_and_access(self):
        fetched = (await self.sync.sessions(self.day))["sessions"]
        self.sync.api.side_effect = OSError()
        offline = await self.sync.sessions(self.day)
        self.assertTrue(offline["cached"])
        self.assertEqual(offline["sessions"], fetched)
        self.assertEqual(offline["sessions"], [self.row])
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
        with patch.object(server, "REC_DIR", self.root), patch.object(server.app.state, "schedule", self.sync):
            sid = await self.record(hub)
        meta = json.loads((self.root / sid / "session.json").read_text())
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
        self.assertEqual(body, {
            "status": "completed", "recordingId": sid, "version": self.row["version"],
            "startTime": self.row["startTime"],
            "durationSeconds": round((meta["stopped_at_ms"] - meta["started_at_ms"]) / 1000)})
        item = json.loads((restored.root / f"take-{sid}.json").read_text())
        self.assertEqual((item["state"], item["attemptId"]), ("sent", "ok"))
        with self.assertRaises(HTTPException):
            restored.queue(sid, "retry")

    async def test_reload_mid_session_is_retry_only(self):
        await self.sync.sessions(self.day)
        with patch.object(server, "REC_DIR", self.root), patch.object(server.app.state, "schedule", self.sync):
            sid = await self.record(server.Hub(), {"spk2": [{"type": "page_reloaded", "server_ms": 1}]})
        self.assertTrue(json.loads((self.sync.root / f"take-{sid}.json").read_text())["incomplete"])
        with self.assertRaises(HTTPException):
            self.sync.queue(sid, "completed")
        self.sync.queue(sid, "retry")
        # an uninterrupted take stays completable
        self.take("clean")
        self.sync.queue("clean", "completed")

    async def test_speaker_devices_must_match_selection(self):
        await self.sync.sessions(self.day)
        for labels in (None, ["spk1"], ["spk1", "spk1"], ["spk1", "spk3"]):
            with self.assertRaises(HTTPException) as caught:
                self.sync.select({**self.selection, "labels": labels}, ["spk1", "spk2"])
            self.assertEqual(caught.exception.status_code, 409)
        booking = self.sync.select({**self.selection, "labels": ["spk2", "spk1"]}, ["spk1", "spk2"])
        self.assertEqual(booking["devices"], {"spk2": "B", "spk1": "A"})
        hub = server.Hub()
        for label in ["spk3", "spk1", "center"]:  # spk2 was replaced after the operator checked
            hub.devices[label] = dict(label=label, ws=AsyncMock(), armed=True, sample_rate=16000, channels=1)
        with patch.object(server, "REC_DIR", self.root), patch.object(server.app.state, "schedule", self.sync):
            self.assertIn("Speaker devices changed", await hub.start("", "B", "", selection=self.selection))
        self.assertIsNone(hub.session)

    async def test_corrupt_files_are_set_aside(self):
        await self.sync.sessions(self.day)
        bad = self.sync.root / "take-0bad.json"
        bad.write_text("{not json")
        (self.sync.root / "take-0shape.json").write_text(json.dumps({"state": "pending"}))
        self.take("good")
        self.sync.queue("good", "retry")
        self.sync.api = Mock(return_value={"id": "ok"})
        await self.sync.flush()
        self.sync.api.assert_called_once()
        self.assertEqual(json.loads((self.sync.root / "take-good.json").read_text())["state"], "sent")
        self.assertFalse(bad.exists())
        self.assertTrue((self.sync.root / "take-0bad.json.bad").exists())
        self.assertTrue((self.sync.root / "take-0shape.json.bad").exists())
        (self.sync.root / "take-1bad.json").write_text("[]")
        self.assertEqual([i["body"]["recordingId"] for i in self.sync.results()], ["good"])
        with self.assertRaises(HTTPException):
            self.sync.queue("1bad", "retry")
        # a broken day cache counts as no cache
        self.sync.cache(self.day).write_text("{")
        self.sync.api = Mock(side_effect=OSError())
        with self.assertRaises(HTTPException) as caught:
            await self.sync.sessions(self.day)
        self.assertEqual(caught.exception.status_code, 503)
        self.sync.cache(self.day).write_text("{")
        with self.assertRaises(HTTPException) as caught:
            self.sync.select(self.selection, ["spk1", "spk2"])
        self.assertEqual(caught.exception.status_code, 409)

    async def test_invalid_rows_are_rejected(self):
        for broken in ({"participants": None}, {"sessionNumber": "2"}, {"sessionId": "../x"},
                       {"version": None}, {"participantNames": ["One"]}):
            self.sync.api = Mock(return_value={"sessions": [{**self.row, **broken}]})
            with self.assertRaises(HTTPException) as caught:
                await self.sync.sessions(self.day)
            self.assertEqual(caught.exception.status_code, 502)
            self.assertFalse(self.sync.cache(self.day).exists())
        self.sync.api = Mock(return_value={"sessions": [{**self.row, "participantNames": [None, "Two"]}]})
        await self.sync.sessions(self.day)
        # an old cache with a malformed row gives a controlled error at start
        self.sync.cache(self.day).write_text(json.dumps({"sessions": [{**self.row, "participants": "AB"}]}))
        with self.assertRaises(HTTPException) as caught:
            self.sync.select(self.selection, ["spk1", "spk2"])
        self.assertEqual(caught.exception.status_code, 409)

    async def test_startup_rebuilds_missing_take(self):
        await self.sync.sessions(self.day)
        with patch.object(server, "REC_DIR", self.root), patch.object(server.app.state, "schedule", self.sync):
            sid = await self.record(server.Hub())
        take = self.sync.root / f"take-{sid}.json"
        expected = json.loads(take.read_text())
        take.unlink()  # the recorder stopped before writing the take file
        other = self.root / "other" / "session.json"
        other.parent.mkdir()
        other.write_text(json.dumps({**json.loads((self.root / sid / "session.json").read_text()),
                                     "session_id": "other", "schedule": {**self.row, "scheduler": "elsewhere"}}))
        (self.root / "broken").mkdir()
        (self.root / "broken" / "session.json").write_text("{")
        restored = Schedule(*self.args)
        restored.recover(self.root)
        self.assertEqual(json.loads(take.read_text()), expected)
        self.assertFalse((restored.root / "take-other.json").exists())
        restored.queue(sid, "retry")
        restored.recover(self.root)  # existing takes are left alone
        self.assertEqual(json.loads(take.read_text())["state"], "pending")

    def test_results_keep_recent_sent(self):
        for i in range(5):
            self.take(f"{i}", "sent")
        for i in range(5, 9):
            self.take(f"{i}")
        self.take("9", "conflict")
        self.assertEqual([i["body"]["recordingId"] for i in self.sync.results()],
                         ["9", "8", "7", "6", "5", "4", "3", "2"])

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


class VideoTests(ScheduleCase):
    """A scheduled take can be completed only if every device that was meant to film has its whole video."""

    ON = dict(camera="on", cam_wanted=True)
    OFF = dict(camera="off", cam_wanted=False)

    async def film(self, cameras, sent=None, reported=None, events=None):
        """Record one take through the hub. Per device: `cameras` status fields, video chunks `sent` to the server,
        chunks `reported` by the iPad (None: it reports no video) and its video `events`. Returns (sid, admin messages)."""
        await self.sync.sessions(self.day)
        hub, admin = server.Hub(), AsyncMock()
        hub.admins.add(admin)
        with patch.object(server, "REC_DIR", self.root), patch.object(server.app.state, "schedule", self.sync):
            for label in ["spk1", "spk2", "center"]:
                hub.devices[label] = dict(label=label, ws=AsyncMock(), armed=True, sample_rate=16000, channels=1,
                                          **cameras.get(label, self.OFF))
            self.assertIsNone(await hub.start("", "B", "", selection=self.selection))
            sid = hub.session["meta"]["session_id"]
            for label in hub.devices:
                for seq in range((sent or {}).get(label, 0)):
                    self.assertEqual(hub.write_video(label, sid, seq, "video/mp4", b"chunk"), "ok")
            await hub.stop()
            for label in list(hub.devices):
                hub.session["files"][label].write(bytes(640))
                chunks = (reported if reported is not None else sent or {}).get(label)
                video = None if chunks is None else dict(chunks=chunks, events=(events or {}).get(label, []))
                await hub.device_finished(label, sid, 160, [], video=video)
        self.assertIsNone(hub.session)
        return sid, [json.loads(c.args[0]) for c in admin.send_text.await_args_list]

    def item(self, sid):
        return next(i for i in self.sync.results() if i["body"]["recordingId"] == sid)

    def assertRetryOnly(self, sid, *reasons):
        self.assertTrue(self.item(sid)["incomplete"])
        self.assertEqual(self.item(sid)["problems"], list(reasons))
        with self.assertRaises(HTTPException) as caught:
            self.sync.queue(sid, "completed")
        self.assertEqual(caught.exception.status_code, 409)
        for reason in reasons:
            self.assertIn(reason, caught.exception.detail)
        self.assertEqual(self.item(sid)["state"], "review")
        self.sync.queue(sid, "retry")
        self.assertEqual(self.item(sid)["body"]["status"], "retry")

    async def test_missing_video_with_valid_audio(self):
        sid, messages = await self.film({"spk1": self.ON})
        self.assertTrue((self.root / sid / "spk1.wav").is_file())
        self.assertTrue(any(m["type"] == "error" and "spk1: no video was recorded" in m["text"] for m in messages))
        self.assertRetryOnly(sid, "spk1: no video was recorded")

    async def test_reported_metadata(self):   # the exact device entry from HAI001-dataset#4
        self.take("old", devices={"spk1": {"frames": 500, "video": {"file": None, "complete": False}}})
        self.assertRetryOnly("old", "spk1: no video was recorded")

    async def test_one_failed_camera_among_several(self):
        sid, _ = await self.film({"spk1": self.ON, "spk2": self.ON, "center": self.ON}, sent={"spk1": 2, "center": 2})
        self.assertRetryOnly(sid, "spk2: no video was recorded")

    async def test_camera_not_open_at_start_is_not_audio_only(self):
        for camera in (dict(camera="error"),                       # page from before cam_wanted
                       dict(camera="error", cam_wanted=True), dict(camera="off", cam_wanted=True)):
            sid, _ = await self.film({"spk1": self.ON, "spk2": camera}, sent={"spk1": 1})
            self.assertRetryOnly(sid, "spk2: no video was recorded")
            for path in self.sync.root.glob("take-*"):
                path.unlink()
            server.shutil.rmtree(self.root / sid)   # the next take may start in the same second

    async def test_full_multimodal_take(self):
        sid, messages = await self.film({"spk1": self.ON, "spk2": self.ON}, sent={"spk1": 3, "spk2": 1})
        devices = json.loads((self.root / sid / "session.json").read_text())["devices"]
        self.assertEqual([(d["video_expected"], d.get("video", {}).get("complete")) for d in devices.values()],
                         [(True, True), (True, True), (False, None)])
        self.assertFalse([m for m in messages if m["type"] == "error"])
        self.assertEqual(self.item(sid)["problems"], [])
        self.sync.queue(sid, "completed")
        self.assertEqual(self.item(sid)["body"]["status"], "completed")

    async def test_intentional_audio_only(self):
        sid, _ = await self.film({})
        self.assertNotIn("video", json.loads((self.root / sid / "session.json").read_text())["devices"]["spk1"])
        self.sync.queue(sid, "completed")

    async def test_cut_video_is_incomplete(self):
        # chunks lost; no report from the iPad
        cases = [dict(reported={"spk1": 3}), dict(reported={})]
        # listed here, not taken from server.VIDEO_CUT, so that dropping one there fails
        cases += [dict(events={"spk1": [{"type": t}]}) for t in (
            "upload_refused", "camera_ended", "camera_closed", "stopped_early", "no_stop_event", "error")]
        for case in cases:
            with self.subTest(case):
                sid, _ = await self.film({"spk1": self.ON}, sent={"spk1": 1}, **case)
                self.assertRetryOnly(sid, "spk1: video spk1.mp4 is incomplete")
                (self.sync.root / f"take-{sid}.json").unlink()
                server.shutil.rmtree(self.root / sid)
        sid, _ = await self.film({"spk1": self.ON}, sent={"spk1": 1}, events={"spk1": [{"type": "camera_muted"}]})
        self.sync.queue(sid, "completed")

    async def test_fewer_chunks_reported_than_received(self):
        sid, _ = await self.film({"spk1": self.ON}, sent={"spk1": 3}, reported={"spk1": 2})
        self.assertRetryOnly(sid, "spk1: video spk1.mp4 is incomplete")

    async def test_files_are_checked_again_on_complete(self):
        sid, _ = await self.film({"spk1": self.ON}, sent={"spk1": 1})
        self.assertFalse(self.item(sid)["incomplete"])
        video = self.root / sid / "spk1.mp4"
        video.write_bytes(b"")
        self.assertEqual(self.item(sid)["problems"], ["spk1: video file spk1.mp4 is empty"])
        with self.assertRaises(HTTPException) as caught:
            self.sync.queue(sid, "completed")
        self.assertEqual(caught.exception.status_code, 409)
        self.assertIn("spk1: video file spk1.mp4 is empty", caught.exception.detail)
        video.unlink()
        self.assertRetryOnly(sid, "spk1: video file spk1.mp4 is missing")

    async def test_metadata_without_usable_video_fields(self):
        folder = self.root / "meta"
        folder.mkdir()
        (folder / "spk1.mp4").write_bytes(b"x")
        for fields, reason in [
                ({"video_expected": True}, "video metadata missing"), ({"video": None}, "video metadata missing"),
                ({"video": {"file": "spk1.mp4"}}, "video spk1.mp4 is incomplete"),
                ({"video": {"file": "spk1.mp4", "complete": True, "incomplete": True}}, "video spk1.mp4 is incomplete")]:
            self.take("meta", devices={"spk1": {"frames": 500, **fields}})
            self.assertRetryOnly("meta", f"spk1: {reason}")

    async def test_take_file_from_before_the_video_check(self):
        path = self.take("old", devices={"spk1": {"frames": 500, "video": {"file": None, "complete": False}}})
        item = json.loads(path.read_text())
        del item["problems"]
        path.write_text(json.dumps({**item, "incomplete": False}))
        self.assertRetryOnly("old", "spk1: no video was recorded")

    async def test_video_from_before_the_completeness_check(self):
        """The old server set `complete` for any file, so an old video cannot be trusted; old audio-only takes can."""
        folder = self.root / "old"
        folder.mkdir()
        (folder / "spk1.mp4").write_bytes(b"x")
        dev = {"frames": 500, "video": {"file": "spk1.mp4", "complete": True, "chunks": 3, "events": []}}
        reason = "spk1: video spk1.mp4 was recorded by an older version that did not check it is complete"
        self.take("old", devices={"spk1": dev})
        self.assertRetryOnly("old", reason)
        self.take("old", devices={"spk1": {"frames": 500}})
        self.sync.queue("old", "completed")

    async def test_recovered_take_is_checked(self):
        sid, _ = await self.film({"spk1": self.ON})
        take = self.sync.root / f"take-{sid}.json"
        expected = take.read_text()
        take.unlink()
        self.sync.recover(self.root)
        self.assertEqual(take.read_text(), expected)
        self.assertRetryOnly(sid, "spk1: no video was recorded")


class CompatibilityTests(IsolatedAsyncioTestCase):
    async def test_manual_recording_without_schedule(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            (root / ".env").write_text("SCHEDULE_URL=https://unrelated.example\n")
            with patch("schedule.__file__", str(root / "schedule.py")), \
                 patch.dict("os.environ", {}, clear=True), patch.dict("sys.modules", {"dotenv": None}):
                self.assertIsNone(server.schedule.configure(root))
            with patch.object(server, "REC_DIR", root), patch.object(server.app.state, "schedule", None):
                hub = server.Hub()
                hub.devices["one"] = dict(label="spk1", speaker="abc", ws=AsyncMock(),
                                          armed=True, sample_rate=16000, channels=1)
                self.assertFalse(hub.state()["scheduleEnabled"])
                self.assertIsNone(await hub.start("manual", "B", ""))
                sid = hub.session["meta"]["session_id"]
                hub.session["files"]["one"].write(bytes(640))
                await hub.stop()
                await hub.device_finished("one", sid, 160, [])
                meta = json.loads((root / sid / "session.json").read_text())
                self.assertNotIn("schedule", meta)
                self.assertEqual(meta["devices"]["spk1"]["speaker_id"], "ABC")
                self.assertTrue((root / sid / "spk1.wav").is_file())
                self.assertFalse((root / ".schedule").exists())

    async def test_manual_recording_needs_participant_ids(self):
        with TemporaryDirectory() as directory, patch.object(server, "REC_DIR", Path(directory)), \
             patch.object(server.app.state, "schedule", None):
            hub = server.Hub()
            for label in ["spk1", "spk2", "center", "lav", "ai"]:
                hub.devices[label] = dict(label=label, ws=AsyncMock(), armed=True, sample_rate=16000, channels=1)
            hub.devices["spk1"]["speaker"] = "ABC"
            for bad in (None, "", "AB", "ABCD", "S01", "A C", "あいう", "aß"):
                hub.devices["spk2"]["speaker"] = bad
                error = await hub.start("", "B", "")
                self.assertIn("participant ID for: spk2", error or "", bad)
                self.assertIsNone(hub.session)
            self.assertEqual(list(Path(directory).iterdir()), [])  # nothing was created
            hub.devices["spk2"]["speaker"] = "abc"
            self.assertEqual(await hub.start("", "B", ""), "Participant IDs must differ: spk1 ABC, spk2 ABC")
            hub.devices["DEF"] = dict(label="DEF", speaker="GHI", ws=AsyncMock(), armed=True, sample_rate=16000, channels=1)
            hub.devices["spk2"]["speaker"] = "def"
            self.assertEqual(await hub.start("", "B", ""), "Participant ID is also another device's name: DEF")
            hub.devices["DEF"]["speaker"] = "DEF"   # its own name is fine, but spk2 has the same ID
            self.assertIn("must differ", await hub.start("", "B", ""))
            del hub.devices["DEF"]
            # left over from when these iPads were speakers: not saved, and no clash with spk1
            hub.devices["ai"]["speaker"] = hub.devices["center"]["speaker"] = "ABC"
            hub.devices["laptop"] = dict(label="laptop", kind="loopback", speaker="", ws=AsyncMock(),
                                         armed=True, sample_rate=16000, channels=2)
            self.assertIsNone(await hub.start("", "B", ""))
            devices = hub.session["meta"]["devices"]
            self.assertEqual({k: d["speaker_id"] for k, d in devices.items()},
                             {"spk1": "ABC", "spk2": "DEF", "center": "", "lav": "", "ai": "", "laptop": ""})
            for f in hub.session["files"].values():
                f.close()

    async def talk(self, *messages):
        """Run one websocket connection that sends these messages, then drops; return what it received."""
        ws = AsyncMock()
        ws.receive.side_effect = [{"type": "x", "text": json.dumps(m)} for m in messages] + [{"type": "websocket.disconnect"}]
        await server.ws_endpoint(ws)
        return [json.loads(c.args[0]) for c in ws.send_text.await_args_list]

    async def test_assigned_ids_survive_reconnect_but_not_a_recording(self):
        admin = {"type": "hello", "role": "admin"}
        ipad = {"type": "hello", "role": "device", "id": "one", "label": "spk1", "speaker": "OLD"}
        assign = {"type": "assign", "id": "one", "speaker": "NEW"}
        with patch.object(server, "hub", server.Hub()) as hub:
            await self.talk(ipad)
            await self.talk(admin, assign, {**assign, "speaker": "ABC"})
            self.assertNotIn("assign", hub.public_devices()[0])
            got = await self.talk(ipad)   # back online with its old stored ID
            self.assertEqual([m for m in got if m["type"] == "assign"], [{"type": "assign", "speaker": "ABC"}])
            self.assertEqual(hub.devices["one"]["speaker"], "ABC")
            got = await self.talk({**ipad, "speaker": "XYZ"})   # delivered once only
            self.assertFalse([m for m in got if m["type"] == "assign"])
            self.assertEqual(hub.devices["one"]["speaker"], "XYZ")
            for state, wanted in (("recording", "XYZ"), ("stopping", "NEW")):
                hub.session = {"state": state, "members": {"one": "spk1"}, "finished": set(), "meta": {
                    "session_id": "s", "name": "", "mode": "B", "started_at_ms": 0, "markers": [], "ai": {}}}
                got = await self.talk(admin, assign)
                self.assertEqual(any(m["type"] == "error" for m in got), state == "recording")
                self.assertEqual(hub.devices["one"]["speaker"], wanted)
            hub.session = None
            await self.talk(ipad, {"type": "status", "label": "Center"})
            self.assertEqual(hub.devices["one"]["label"], "center")

    def test_special_device_names_ignore_case(self):
        for name, label in {"Center": "center", "LAV": "lav", "AI": "ai", "AI-Gemini": "ai-gemini", "AI2": "ai2",
                            "ai": "ai", "Ai": "Ai", "Aiko": "Aiko", "AIKO": "AIKO", "Alice": "Alice"}.items():
            self.assertEqual(server.clean_label(name), label)

    def test_root_paths_and_opt_in(self):
        import tools.init_schedule as init
        root = Path(__file__).resolve().parents[1]
        self.assertEqual(server.REC_DIR, root / "recordings")
        self.assertEqual(server.CERT_DIR, root / "certs")
        self.assertEqual(server.STATIC, root / "static")
        with TemporaryDirectory() as directory, patch.dict("os.environ", {}, clear=True):
            demo = Path(directory)
            (demo / "schedule_manager").mkdir()
            with patch.object(init, "__file__", str(demo / "tools/init_schedule.py")), \
                 patch("schedule.__file__", str(demo / "schedule.py")), patch("os.umask"):
                init.main()
                sync = server.schedule.configure(demo / "recordings")
                self.assertEqual(sync.url, "http://127.0.0.1:3000")
                self.assertIn(sync.token, (demo / "schedule_manager/.env.development.local").read_text())
                with self.assertRaises(SystemExit):
                    init.main()

    def test_init_completes_partial_setup(self):
        import tools.init_schedule as init
        with TemporaryDirectory() as directory:
            demo = Path(directory)
            (demo / "schedule_manager").mkdir()
            manager = demo / "schedule_manager/.env.development.local"
            manager.write_text("RECORDER_API_TOKEN=" + "t" * 64 + "\n")
            with patch.object(init, "__file__", str(demo / "tools/init_schedule.py")), patch("os.umask"):
                init.main()
                self.assertEqual(manager.read_text(), "RECORDER_API_TOKEN=" + "t" * 64 + "\n")
                self.assertIn("RECORDER_API_TOKEN=" + "t" * 64 + "\n", (demo / ".env.schedule.local").read_text())
                manager.unlink()
                init.main()
                self.assertEqual(manager.read_text(), "RECORDER_API_TOKEN=" + "t" * 64 + "\n")
