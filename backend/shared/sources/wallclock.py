import asyncio
import os

DEFAULT_FETCH_BUDGET_S = float(os.environ.get("PBPSTATS_FETCH_BUDGET_S", "180"))


def fetch_wallclock(items, afetch, workers: int, budget_s: float = DEFAULT_FETCH_BUDGET_S,
                    client_factory=None):
    async def run():
        client = client_factory() if client_factory is not None else None
        if client is not None:
            await client.__aenter__()
        try:
            sem = asyncio.Semaphore(max(1, workers))

            async def one(item):
                async with sem:
                    try:
                        return item, await asyncio.wait_for(
                            afetch(item, client), timeout=budget_s), None
                    except Exception as exc:
                        return item, None, exc

            tasks = [asyncio.ensure_future(one(it)) for it in items]
            out = []
            for fut in asyncio.as_completed(tasks):
                out.append(await fut)
            return out
        finally:
            if client is not None:
                await client.__aexit__(None, None, None)

    return asyncio.run(run())
