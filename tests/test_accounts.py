"""Accounts, cloud saves and friends. Run with .venv/bin/python -m unittest discover -s tests -v."""
import tempfile
import unittest
from datetime import timedelta
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select

from app import db, security
from app.main import createApp
from app.models import AuthSession, utcNow

password = "correct horse battery"


class AccountTestCase(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        db.useDatabase(f"sqlite:///{Path(self.folder.name) / 'test.db'}")
        # Cheap hashes keep the suite fast; real ones are checked in PasswordTests.
        self.realN = security.scryptN
        security.scryptN = 2**10
        for limiter in (security.userFailures, security.addressFailures, security.signups):
            limiter.clear()
        self.app = createApp()

    def tearDown(self):
        security.scryptN = self.realN
        db.useDatabase("sqlite:///:memory:")
        self.folder.cleanup()

    def client(self) -> TestClient:
        # https so the Secure session cookie is sent back.
        return TestClient(self.app, base_url="https://testserver")

    def signup(self, username: str, client: TestClient | None = None) -> TestClient:
        client = client or self.client()
        response = client.post("/api/account/signup", json={"username": username, "password": password})
        self.assertEqual(response.status_code, 201, response.text)
        return client


class PasswordTests(unittest.TestCase):
    def testHashesVerifyAndAreSalted(self):
        first = security.hashPassword("hunter22hunter")
        second = security.hashPassword("hunter22hunter")
        self.assertNotEqual(first, second)
        self.assertTrue(security.verifyPassword("hunter22hunter", first))
        self.assertFalse(security.verifyPassword("hunter22hunteR", first))
        self.assertFalse(security.verifyPassword("anything", "garbage"))


class AccountTests(AccountTestCase):
    def testSignupSignsInAndSetsAHardenedCookie(self):
        client = self.client()
        response = client.post("/api/account/signup", json={"username": "Jack_1", "password": password})
        self.assertEqual(response.status_code, 201)
        cookie = response.headers["set-cookie"].lower()
        for flag in ("httponly", "secure", "samesite=lax"):
            self.assertIn(flag, cookie)
        me = client.get("/api/account/me").json()["user"]
        self.assertEqual(me["username"], "Jack_1")
        self.assertEqual(client.get("/api/account/me").headers["cache-control"], "no-store")

    def testUsernamesAreUniqueIgnoringCase(self):
        self.signup("Jack")
        response = self.client().post("/api/account/signup", json={"username": "jACK", "password": password})
        self.assertEqual(response.status_code, 409)

    def testRejectsBadUsernamesAndShortPasswords(self):
        client = self.client()
        for username in ("ab", "has space", "x" * 21, "émile", "<script>"):
            response = client.post("/api/account/signup", json={"username": username, "password": password})
            self.assertEqual(response.status_code, 422, username)
        response = client.post("/api/account/signup", json={"username": "okname", "password": "short"})
        self.assertEqual(response.status_code, 422)

    def testLoginIsCaseInsensitiveAndWrongPasswordFails(self):
        self.signup("Jack")
        client = self.client()
        self.assertEqual(client.post("/api/account/login", json={"username": "jack", "password": "nope nope"}).status_code, 401)
        self.assertEqual(client.post("/api/account/login", json={"username": "nobody", "password": password}).status_code, 401)
        self.assertEqual(client.post("/api/account/login", json={"username": " JACK ", "password": password}).status_code, 200)
        self.assertEqual(client.get("/api/account/me").json()["user"]["username"], "Jack")

    def testSignedOutCallsAreRefused(self):
        client = self.client()
        self.assertIsNone(client.get("/api/account/me").json()["user"])
        self.assertEqual(client.get("/api/saves/dustline").status_code, 401)
        self.assertEqual(client.get("/api/friends").status_code, 401)

    def testLogoutEndsOnlyThisSession(self):
        laptop = self.signup("Jack")
        phone = self.client()
        phone.post("/api/account/login", json={"username": "Jack", "password": password})
        laptop.post("/api/account/logout")
        self.assertIsNone(laptop.get("/api/account/me").json()["user"])
        self.assertIsNotNone(phone.get("/api/account/me").json()["user"])

    def testLogoutEverywhere(self):
        laptop = self.signup("Jack")
        phone = self.client()
        phone.post("/api/account/login", json={"username": "Jack", "password": password})
        self.assertEqual(laptop.post("/api/account/logoutEverywhere").status_code, 200)
        self.assertIsNone(phone.get("/api/account/me").json()["user"])
        self.assertIsNone(laptop.get("/api/account/me").json()["user"])

    def testPasswordChangeSignsOutOtherDevices(self):
        laptop = self.signup("Jack")
        phone = self.client()
        phone.post("/api/account/login", json={"username": "Jack", "password": password})
        wrong = laptop.post("/api/account/password", json={"currentPassword": "not it at all", "newPassword": "a new password"})
        self.assertEqual(wrong.status_code, 403)
        ok = laptop.post("/api/account/password", json={"currentPassword": password, "newPassword": "a new password"})
        self.assertEqual(ok.status_code, 200)
        self.assertIsNotNone(laptop.get("/api/account/me").json()["user"])
        self.assertIsNone(phone.get("/api/account/me").json()["user"])
        fresh = self.client()
        self.assertEqual(fresh.post("/api/account/login", json={"username": "Jack", "password": password}).status_code, 401)
        self.assertEqual(fresh.post("/api/account/login", json={"username": "Jack", "password": "a new password"}).status_code, 200)

    def testExpiredSessionsAreRejected(self):
        client = self.signup("Jack")
        with next(db.getDb()) as session:
            for found in session.scalars(select(AuthSession)):
                found.expiresAt = utcNow() - timedelta(seconds=1)
            session.commit()
        self.assertIsNone(client.get("/api/account/me").json()["user"])

    def testRepeatedWrongPasswordsAreThrottled(self):
        self.signup("Jack")
        client = self.client()
        codes = [
            client.post("/api/account/login", json={"username": "Jack", "password": "wrong wrong"}).status_code
            for _ in range(12)
        ]
        self.assertEqual(codes[:10], [401] * 10)
        self.assertEqual(codes[10:], [429, 429])
        # Even the right password waits out the window.
        self.assertEqual(client.post("/api/account/login", json={"username": "Jack", "password": password}).status_code, 429)

    def testCrossSiteWritesAreRefused(self):
        client = self.signup("Jack")
        evil = client.post("/api/account/logout", headers={"Origin": "https://evil.example"})
        self.assertEqual(evil.status_code, 403)
        same = client.put("/api/saves/dustline", json={"data": {"a": 1}}, headers={"Origin": "https://testserver"})
        self.assertEqual(same.status_code, 200)

    def testDeleteAccountRemovesEverything(self):
        jack = self.signup("Jack")
        sam = self.signup("Sam")
        jack.put("/api/saves/dustline", json={"data": {"credits": 5}})
        jack.post("/api/friends/requests", json={"username": "Sam"})
        sam.post("/api/friends/Jack/accept")
        self.assertEqual(jack.post("/api/account/delete", json={"password": "wrong wrong"}).status_code, 403)
        self.assertEqual(jack.post("/api/account/delete", json={"password": password}).status_code, 200)
        self.assertIsNone(jack.get("/api/account/me").json()["user"])
        self.assertEqual(sam.get("/api/friends").json()["friends"], [])
        # The name is free again.
        self.signup("jack")


class SaveTests(AccountTestCase):
    def testEmptySaveThenWriteAndRead(self):
        client = self.signup("Jack")
        empty = client.get("/api/saves/dustline").json()
        self.assertEqual((empty["revision"], empty["data"]), (0, None))
        stats = [{"label": "Levels cleared", "value": "3 / 8"}, {"label": "Score", "value": 1200}]
        written = client.put("/api/saves/dustline", json={"data": {"credits": 40}, "stats": stats, "baseRevision": 0}).json()
        self.assertEqual(written["revision"], 1)
        loaded = client.get("/api/saves/dustline").json()
        self.assertEqual(loaded["data"], {"credits": 40})
        self.assertEqual(loaded["stats"], stats)
        summary = {item["game"]: item for item in client.get("/api/saves").json()["saves"]}
        self.assertTrue(summary["dustline"]["hasProgress"])
        self.assertFalse(summary["lanternwake"]["hasProgress"])
        self.assertNotIn("data", summary["dustline"])

    def testStaleRevisionConflictsUnlessForced(self):
        client = self.signup("Jack")
        client.put("/api/saves/lanternwake", json={"data": {"xp": 1}, "baseRevision": 0})
        client.put("/api/saves/lanternwake", json={"data": {"xp": 2}, "baseRevision": 1})
        stale = client.put("/api/saves/lanternwake", json={"data": {"xp": 9}, "baseRevision": 1})
        self.assertEqual(stale.status_code, 409)
        self.assertEqual(stale.json()["conflict"]["data"], {"xp": 2})
        forced = client.put("/api/saves/lanternwake", json={"data": {"xp": 9}, "baseRevision": 1, "force": True})
        self.assertEqual(forced.json()["revision"], 3)

    def testResetKeepsARevisionSoOtherDevicesNotice(self):
        client = self.signup("Jack")
        client.put("/api/saves/dustline", json={"data": {"credits": 40}, "stats": [{"label": "x", "value": 1}]})
        reset = client.delete("/api/saves/dustline").json()
        self.assertEqual(reset["revision"], 2)
        loaded = client.get("/api/saves/dustline").json()
        self.assertEqual((loaded["data"], loaded["stats"], loaded["hasProgress"]), (None, [], False))

    def testSavesArePrivateToEachPlayer(self):
        jack = self.signup("Jack")
        sam = self.signup("Sam")
        jack.put("/api/saves/dustline", json={"data": {"credits": 40}})
        self.assertIsNone(sam.get("/api/saves/dustline").json()["data"])

    def testRejectsUnknownGamesOversizeSavesAndBadStats(self):
        client = self.signup("Jack")
        self.assertEqual(client.put("/api/saves/minesweeper", json={"data": {}}).status_code, 404)
        huge = {"blob": "x" * 600_000}
        self.assertEqual(client.put("/api/saves/dustline", json={"data": huge}).status_code, 413)
        tooMany = [{"label": f"s{index}", "value": index} for index in range(9)]
        self.assertEqual(client.put("/api/saves/dustline", json={"data": {}, "stats": tooMany}).status_code, 422)
        longValue = [{"label": "x", "value": "y" * 49}]
        self.assertEqual(client.put("/api/saves/dustline", json={"data": {}, "stats": longValue}).status_code, 422)
        notJson = client.put("/api/saves/dustline", content=b"{nope", headers={"content-type": "application/json"})
        self.assertEqual(notJson.status_code, 422)


class FriendTests(AccountTestCase):
    def testRequestAcceptAndSeeStats(self):
        jack = self.signup("Jack")
        sam = self.signup("Sam")
        sam.put("/api/saves/dustline", json={"data": {"c": 1}, "stats": [{"label": "Score", "value": 900}]})
        self.assertEqual(jack.get("/api/players/sam").status_code, 404)  # not friends yet

        sent = jack.post("/api/friends/requests", json={"username": "sam"}).json()
        self.assertEqual(sent["status"], "pending")
        self.assertEqual([entry["username"] for entry in jack.get("/api/friends").json()["outgoing"]], ["Sam"])
        self.assertEqual([entry["username"] for entry in sam.get("/api/friends").json()["incoming"]], ["Jack"])
        self.assertEqual(jack.post("/api/friends/Sam/accept").status_code, 404)  # can't accept your own

        self.assertEqual(sam.post("/api/friends/jack/accept").status_code, 200)
        self.assertEqual([entry["username"] for entry in jack.get("/api/friends").json()["friends"]], ["Sam"])
        profile = jack.get("/api/players/Sam").json()
        dustline = next(item for item in profile["saves"] if item["game"] == "dustline")
        self.assertEqual(dustline["stats"], [{"label": "Score", "value": 900}])
        self.assertEqual(profile["friendCount"], 1)
        self.assertNotIn("data", dustline)

    def testAskingBackAcceptsAndDuplicatesAreRefused(self):
        jack = self.signup("Jack")
        sam = self.signup("Sam")
        jack.post("/api/friends/requests", json={"username": "Sam"})
        self.assertEqual(jack.post("/api/friends/requests", json={"username": "Sam"}).status_code, 409)
        self.assertEqual(sam.post("/api/friends/requests", json={"username": "Jack"}).json()["status"], "accepted")
        self.assertEqual(sam.post("/api/friends/requests", json={"username": "Jack"}).status_code, 409)

    def testCannotFriendYourselfOrNobody(self):
        jack = self.signup("Jack")
        self.assertEqual(jack.post("/api/friends/requests", json={"username": "jack"}).status_code, 400)
        self.assertEqual(jack.post("/api/friends/requests", json={"username": "ghost"}).status_code, 404)

    def testDeclineCancelAndUnfriend(self):
        jack = self.signup("Jack")
        sam = self.signup("Sam")
        jack.post("/api/friends/requests", json={"username": "Sam"})
        sam.delete("/api/friends/Jack")  # decline
        self.assertEqual(jack.get("/api/friends").json()["outgoing"], [])
        jack.post("/api/friends/requests", json={"username": "Sam"})
        sam.post("/api/friends/Jack/accept")
        jack.delete("/api/friends/Sam")  # unfriend
        self.assertEqual(sam.get("/api/friends").json()["friends"], [])
        self.assertEqual(sam.get("/api/players/Jack").status_code, 404)


if __name__ == "__main__":
    unittest.main()
