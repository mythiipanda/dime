import asyncio
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from shared.sources.wallclock import fetch_wallclock


def fast(item, client):
    async def go():
        return item * 2
    return go()


def test_all_fast_fetches_complete():
    async def afetch(item, client):
        await asyncio.sleep(0)
        return item * 2
    results = fetch_wallclock([1, 2, 3, 4], afetch, workers=2, budget_s=5)
    by_item = {item: res for item, res, err in results}
    assert by_item == {1: 2, 2: 4, 3: 6, 4: 8}
    assert all(err is None for _, _, err in results)


def test_over_budget_fetch_abandoned_and_does_not_block():
    started = time.monotonic()

    async def afetch(item, client):
        if item == "stuck":
            await asyncio.sleep(3600)
            return "never"
        await asyncio.sleep(0.05)
        return item

    results = fetch_wallclock(["stuck", "a", "b"], afetch, workers=3, budget_s=0.5)
    elapsed = time.monotonic() - started
    assert elapsed < 5, f"wall-clock budget not enforced: {elapsed:.1f}s"
    by_item = {item: (res, err) for item, res, err in results}
    assert by_item["a"] == ("a", None)
    assert by_item["b"] == ("b", None)
    res, err = by_item["stuck"]
    assert res is None and err is not None


def test_completion_order_not_in_order():
    async def afetch(item, client):
        if item == 0:
            await asyncio.sleep(0.4)
        else:
            await asyncio.sleep(0.01)
        return item

    results = fetch_wallclock(list(range(6)), afetch, workers=6, budget_s=5)
    order = [item for item, res, err in results]
    assert order[0] != 0, "in-order write stall: first item completed first despite being slowest"
    assert sorted(order) == list(range(6))


def test_cancellation_reaches_the_fetch_coroutine():
    cancelled = []

    async def afetch(item, client):
        try:
            await asyncio.sleep(3600)
        except asyncio.CancelledError:
            cancelled.append(item)
            raise
        return item

    fetch_wallclock(["x"], afetch, workers=1, budget_s=0.2)
    assert cancelled == ["x"], "abandoned fetch was never cancelled — socket would stay open"


def test_client_factory_lifecycle():
    events = []

    class FakeClient:
        async def __aenter__(self):
            events.append("enter")
            return self

        async def __aexit__(self, *a):
            events.append("exit")

    async def afetch(item, client):
        assert isinstance(client, FakeClient)
        return item

    results = fetch_wallclock([1], afetch, workers=1, budget_s=2,
                              client_factory=FakeClient)
    assert [r for _, r, _ in results] == [1]
    assert events == ["enter", "exit"]
