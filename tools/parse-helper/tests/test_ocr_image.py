"""POST /v1/ocr-image and ocr_image(): words in one picture, read on this machine."""

import io

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from plexus_parse_helper.cache import ParseCache
from plexus_parse_helper.jobs import JobManager
from plexus_parse_helper.ocr import TILE_FULL, Observation, ocr_image
from plexus_parse_helper.server import MAX_IMAGE_BODY, create_app

TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}


def _png(w=320, h=200) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (w, h), "white").save(buf, format="PNG")
    return buf.getvalue()


def _client(tmp_path, runner):
    app = create_app(
        token=TOKEN,
        jobs=JobManager(runner=lambda *a: {}),
        cache=ParseCache(tmp_path / "cache", max_bytes=1_000_000),
        image_runner=runner,
    )
    return TestClient(app)


def test_bytes_are_read_and_text_returned(tmp_path):
    seen = []

    def runner(source):
        seen.append(source)
        return {"text": "lab notebook\nweek 3"}

    client = _client(tmp_path, runner)
    data = _png()
    res = client.post("/v1/ocr-image", content=data, headers={**AUTH, "Content-Type": "image/png"})
    assert res.status_code == 200
    body = res.json()
    assert body["text"] == "lab notebook\nweek 3"
    assert body["engine"] == "vision"
    assert isinstance(body["elapsedMs"], int)
    assert seen == [data]


def test_json_path_is_validated(tmp_path):
    seen = []
    client = _client(tmp_path, lambda source: seen.append(source) or {"text": "hello"})
    pic = tmp_path / "scan.png"
    pic.write_bytes(_png())
    ok = client.post("/v1/ocr-image", json={"path": str(pic)}, headers=AUTH)
    assert ok.status_code == 200
    assert ok.json()["text"] == "hello"
    assert seen == [str(pic)]

    assert client.post("/v1/ocr-image", json={"path": "scan.png"}, headers=AUTH).status_code == 400
    assert client.post("/v1/ocr-image", json={}, headers=AUTH).status_code == 400
    assert client.post("/v1/ocr-image", json={"path": str(tmp_path / "gone.png")}, headers=AUTH).status_code == 404
    notes = tmp_path / "notes.txt"
    notes.write_text("x")
    assert client.post("/v1/ocr-image", json={"path": str(notes)}, headers=AUTH).status_code == 415
    folder = tmp_path / "folder.png"
    folder.mkdir()
    assert client.post("/v1/ocr-image", json={"path": str(folder)}, headers=AUTH).status_code == 400
    assert len(seen) == 1


def test_auth_type_and_size_limits(tmp_path):
    calls = []
    client = _client(tmp_path, lambda source: calls.append(source) or {"text": "x"})
    data = _png()
    assert client.post("/v1/ocr-image", content=data, headers={"Content-Type": "image/png"}).status_code == 401
    wrong = {"Authorization": "Bearer nope", "Content-Type": "image/png"}
    assert client.post("/v1/ocr-image", content=data, headers=wrong).status_code == 401
    pdf = {**AUTH, "Content-Type": "application/pdf"}
    assert client.post("/v1/ocr-image", content=b"%PDF-1.4", headers=pdf).status_code == 415
    empty = {**AUTH, "Content-Type": "image/jpeg"}
    assert client.post("/v1/ocr-image", content=b"", headers=empty).status_code == 400
    big = b"\0" * (MAX_IMAGE_BODY + 1)
    assert client.post("/v1/ocr-image", content=big, headers={**AUTH, "Content-Type": "image/png"}).status_code == 413
    assert calls == []


def test_unreadable_picture_is_422_and_engine_failure_500(tmp_path):
    def bad(_source):
        raise ValueError("not a picture")

    def broken(_source):
        raise RuntimeError("Vision missing")

    headers = {**AUTH, "Content-Type": "image/png"}
    assert _client(tmp_path, bad).post("/v1/ocr-image", content=b"junk", headers=headers).status_code == 422
    res = _client(tmp_path, broken).post("/v1/ocr-image", content=b"junk", headers=headers)
    assert res.status_code == 500


def test_cross_origin_is_refused_before_reading(tmp_path):
    calls = []
    client = _client(tmp_path, lambda source: calls.append(source) or {"text": "x"})
    res = client.post("/v1/ocr-image", content=_png(), headers={**AUTH, "Content-Type": "image/png", "Origin": "https://evil.example"})
    assert res.status_code == 403
    assert calls == []


def _obs(text, x, y, w=0.2, h=0.05):
    return Observation(text=text, conf=0.9, box=(x, y, w, h))


def test_ocr_image_orders_lines_and_drops_repeats(tmp_path):
    lines = [_obs("bottom line", 0.1, 0.1), _obs("top  line", 0.1, 0.8), _obs("top right", 0.6, 0.8), _obs("top  line", 0.1, 0.8)]
    got = ocr_image(_png(), recognize=lambda img: lines)
    assert got["lines"] == ["top line", "top right", "bottom line"]
    assert got["text"] == "top line\ntop right\nbottom line"
    assert (got["width"], got["height"]) == (320, 200)

    pic = tmp_path / "pic.png"
    pic.write_bytes(_png(40, 30))
    assert ocr_image(str(pic), recognize=lambda img: [])["text"] == ""


def test_ocr_image_downscales_huge_pictures_and_tiles_crowded_ones():
    sizes = []

    def recognize(img):
        sizes.append(img.size)
        if len(sizes) == 1:
            return [_obs(f"w{i}", 0.0, 0.0) for i in range(TILE_FULL)]
        return [_obs("tile word", 0.1, 0.5)]

    got = ocr_image(_png(8192, 1024), recognize=recognize)
    assert sizes[0] == (4096, 512)
    assert len(sizes) > 1
    assert got["text"] == "tile word"


def test_ocr_image_rejects_non_pictures():
    with pytest.raises(ValueError):
        ocr_image(b"not an image", recognize=lambda img: [])
