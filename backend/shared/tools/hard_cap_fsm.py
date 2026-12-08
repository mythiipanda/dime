from dataclasses import dataclass
from typing import Any, Iterable, Mapping

FIRST_APRON = "first apron"
SECOND_APRON = "second apron"
HARD_CAP_APRONS = (FIRST_APRON, SECOND_APRON)
HARD_CAP_STATES = (
    "uncapped",
    "first_apron",
    "second_apron",
    "first_and_second_apron",
)
_TRIGGER_PARTS = ("none", "first", "second", "both")
_PAYROLL_PARTS = (
    "within_both",
    "over_first_only",
    "over_second_only",
    "over_both",
)
HARD_CAP_EVENTS = tuple(
    f"{trigger}_{payroll}"
    for trigger in _TRIGGER_PARTS
    for payroll in _PAYROLL_PARTS
)
_STATE_APRONS = {
    "uncapped": (),
    "first_apron": (FIRST_APRON,),
    "second_apron": (SECOND_APRON,),
    "first_and_second_apron": (FIRST_APRON, SECOND_APRON),
}
_TRIGGER_APRONS = {
    "none": (),
    "first": (FIRST_APRON,),
    "second": (SECOND_APRON,),
    "both": (FIRST_APRON, SECOND_APRON),
}
_PAYROLL_FLAGS = {
    "within_both": (False, False),
    "over_first_only": (True, False),
    "over_second_only": (False, True),
    "over_both": (True, True),
}


@dataclass(frozen=True)
class HardCapTransition:
    state_before: str
    event: str
    state_after: str
    transaction_legal: bool
    activated_aprons: tuple[str, ...]
    persistent_aprons: tuple[str, ...]
    active_violations: tuple[str, ...]
    trigger_violations: tuple[str, ...]


def _state_for_aprons(aprons: tuple[str, ...]) -> str:
    first = FIRST_APRON in aprons
    second = SECOND_APRON in aprons
    if first and second:
        return "first_and_second_apron"
    if first:
        return "first_apron"
    if second:
        return "second_apron"
    return "uncapped"


def _row(state: str, event: str) -> HardCapTransition:
    trigger_part, payroll_part = event.split("_", 1)
    active = tuple(_STATE_APRONS[state])
    triggered = tuple(_TRIGGER_APRONS[trigger_part])
    over_first, over_second = _PAYROLL_FLAGS[payroll_part]
    over = {FIRST_APRON: over_first, SECOND_APRON: over_second}
    active_violations = tuple(apron for apron in active if over[apron])
    trigger_violations = tuple(apron for apron in triggered if over[apron])
    legal = not active_violations and not trigger_violations
    activated = tuple(apron for apron in triggered if apron not in active) if legal else ()
    after = tuple(dict.fromkeys(active + activated)) if legal else active
    return HardCapTransition(
        state_before=state,
        event=event,
        state_after=_state_for_aprons(after),
        transaction_legal=legal,
        activated_aprons=activated,
        persistent_aprons=active,
        active_violations=active_violations,
        trigger_violations=trigger_violations,
    )


HARD_CAP_TRANSITIONS = tuple(
    _row(state, event)
    for state in HARD_CAP_STATES
    for event in HARD_CAP_EVENTS
)
_TRANSITIONS = {(row.state_before, row.event): row for row in HARD_CAP_TRANSITIONS}


def split_hard_cap_aprons(value: str | Iterable[str] | None) -> list[str]:
    raw: list[str] = []
    if isinstance(value, str):
        raw = value.split("+")
    elif value is not None:
        for item in value:
            raw.extend(str(item).split("+"))
    return list(dict.fromkeys(part for part in raw if part))


def merge_hard_cap_aprons(active: str | Iterable[str] | None,
                          triggered: str | Iterable[str] | None) -> list[str]:
    return split_hard_cap_aprons([*split_hard_cap_aprons(active),
                                  *split_hard_cap_aprons(triggered)])


def hard_cap_state(active_hard_caps: str | Iterable[str] | None) -> str:
    known = tuple(apron for apron in split_hard_cap_aprons(active_hard_caps)
                  if apron in HARD_CAP_APRONS)
    return _state_for_aprons(known)


def hard_cap_event(trigger_aprons: str | Iterable[str] | None,
                   payroll_after: int, lines: Mapping[str, Any]) -> str:
    aprons = split_hard_cap_aprons(trigger_aprons)
    unknown = [apron for apron in aprons if apron not in HARD_CAP_APRONS]
    if unknown:
        raise ValueError(f"unknown hard-cap apron: {unknown[0]}")
    first = FIRST_APRON in aprons
    second = SECOND_APRON in aprons
    trigger = "both" if first and second else "first" if first else "second" if second else "none"
    over_first = int(payroll_after) > int(lines["apron1"])
    over_second = int(payroll_after) > int(lines["apron2"])
    if over_first and over_second:
        payroll = "over_both"
    elif over_first:
        payroll = "over_first_only"
    elif over_second:
        payroll = "over_second_only"
    else:
        payroll = "within_both"
    return f"{trigger}_{payroll}"


def evaluate_hard_cap_transition(active_hard_caps: str | Iterable[str] | None,
                                 trigger_aprons: str | Iterable[str] | None,
                                 payroll_after: int,
                                 lines: Mapping[str, Any]) -> dict[str, Any]:
    before_aprons = [apron for apron in split_hard_cap_aprons(active_hard_caps)
                     if apron in HARD_CAP_APRONS]
    triggered = split_hard_cap_aprons(trigger_aprons)
    state_before = hard_cap_state(before_aprons)
    event = hard_cap_event(triggered, payroll_after, lines)
    row = _TRANSITIONS[(state_before, event)]
    activated = [apron for apron in triggered
                 if apron in HARD_CAP_APRONS and apron not in before_aprons] if row.transaction_legal else []
    after_aprons = [*before_aprons, *activated] if row.transaction_legal else list(before_aprons)
    return {
        "state_before": row.state_before,
        "event": row.event,
        "state_after": hard_cap_state(after_aprons),
        "transaction_legal": row.transaction_legal,
        "triggered_aprons": triggered,
        "activated_aprons": activated,
        "persistent_aprons": list(before_aprons),
        "active_violations": list(row.active_violations),
        "trigger_violations": list(row.trigger_violations),
        "active_hard_caps_before": list(before_aprons),
        "active_hard_caps_after": after_aprons,
    }
