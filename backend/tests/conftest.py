from functools import partial
from types import SimpleNamespace

import httpx
import pytest
from anyio.from_thread import start_blocking_portal

from main import app


@pytest.fixture
def client():
    transport = httpx.ASGITransport(app=app)
    with start_blocking_portal() as portal:
        session = httpx.AsyncClient(transport=transport, base_url="http://test.local")
        try:
            def request(method, path, **kwargs):
                return portal.call(partial(session.request, method, path, **kwargs))

            yield SimpleNamespace(get=partial(request, "GET"), post=partial(request, "POST"))
        finally:
            portal.call(session.aclose)
