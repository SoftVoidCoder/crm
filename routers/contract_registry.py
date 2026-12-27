import datetime
import html
import json
import os
import random
import re
import secrets
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi import APIRouter, Body, File, Form, Request, UploadFile

from database import get_connection, audit_log, create_notification
from permissions import DIRECTOR_ROLE, require_approved_user, has_permission
from routers.projects import _lookup_company_by_inn
from settings import PUBLIC_BASE_URL
from utils import send_email_task
from services.document_content_index_service import _extract_docx_text, _extract_pdf_text, _read_text_file

router = APIRouter()

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FILES_DIR = os.path.join(BASE_DIR, "uploads", "contract_registry")
MAX_FILE_BYTES = 25 * 1024 * 1024

CONTRACT_TEXT_FIELDS = {
    "number", "extra_number", "incoming_number", "gov_reg_number", "created_date", "concluded_date", "end_date",
    "currency", "kind", "responsible", "initiator", "tender", "category", "subject", "note", "basis", "notify_date",
    "prolongation_terms", "sent_for_signing_date", "signed_date", "signing_method", "sent_to_counterparty_date",
    "original_status", "status", "prepayment_terms", "closing_info", "object_info", "insurance_info", "owner_approval",
}
CONTRACT_INT_FIELDS = {
    "doc_type_id", "folder_id", "seq_no", "flagged", "vat_enabled", "vat_manual", "notify_enabled", "notify_days",
    "internal_only", "payment_deferral", "framework", "prolongation", "indefinite", "on_counterparty_signing",
    "signed", "on_counterparty_review",
}
CONTRACT_REAL_FIELDS = {"amount", "vat_rate", "vat_amount"}
COUNTERPARTY_FIELDS = {"name", "short_name", "inn", "kpp", "ogrn", "legal_address", "director", "phone", "email", "status", "note", "legal_form", "country", "passport"}
# ЮЛ РФ, ИП, физлицо, иностранная компания: INN length differs, foreign companies have none.
LEGAL_FORMS = {"ul": 10, "ip": 12, "fl": 12, "foreign": 0}
APPROVAL_STATUSES = {"pending", "approved", "approved_with_notes", "rejected"}
CONTRACT_STATUSES = {"draft", "approval", "approved", "active", "executed", "terminated", "archive"}
KINDS = {"other", "expense", "income"}
DATE_FIELDS = {"created_date", "concluded_date", "end_date", "notify_date", "sent_for_signing_date", "signed_date", "sent_to_counterparty_date"}
# Card sections stored as rows in cr_items; their columns are defined in static/contract_registry.js.
ITEM_SECTIONS = {
    "payments", "specs", "stages", "court", "claims", "other", "supplements", "subcontracts",
    "tasks", "costs", "letters", "access", "movements", "poa", "passes",
}
PARAM_TYPES = {"text", "number", "date", "list", "bool"}


def _actor(request: Request, action: str = "read"):
    actor = require_approved_user(request)
    if not actor or not has_permission(actor, "documents", action):
        return None
    return actor


def _text(value, limit: int = 4000) -> str:
    return str(value if value is not None else "").strip()[:limit]


def _int(value) -> int:
    try:
        return int(float(value or 0))
    except (TypeError, ValueError):
        return 0


def _real(value) -> float:
    try:
        return round(float(str(value or 0).replace(",", ".").replace(" ", "")), 2)
    except (TypeError, ValueError):
        return 0.0


def _date(value) -> str:
    raw = _text(value, 20)
    if not raw:
        return ""
    for fmt in ("%Y-%m-%d", "%d.%m.%Y"):
        try:
            return datetime.datetime.strptime(raw, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return ""


def _rows(cursor) -> list[dict]:
    return [dict(row) for row in cursor.fetchall()]


def _json(value, default):
    try:
        parsed = json.loads(value or "")
        return parsed if isinstance(parsed, type(default)) else default
    except (TypeError, ValueError):
        return default


def _clean_data(data) -> dict:
    # Section rows are free-form but bounded: flat string/number values only.
    if not isinstance(data, dict):
        return {}
    clean = {}
    for key, value in list(data.items())[:40]:
        key = _text(key, 40)
        if not key:
            continue
        clean[key] = value if isinstance(value, (int, float)) and not isinstance(value, bool) else _text(value)
    return clean


def format_contract_number(doc_type: dict, seq_no: int, year: int | None = None) -> str:
    digits = max(0, min(12, _int(doc_type.get("digits"))))
    core = str(seq_no).zfill(digits) if digits else str(seq_no)
    number = f"{doc_type.get('prefix') or ''}{core}{doc_type.get('postfix') or ''}"
    if _int(doc_type.get("add_year")):
        number += str(year or datetime.date.today().year)
    return number


def _vat(amount: float, rate: float) -> float:
    # Contract amount is VAT-inclusive, as in the registry columns "Сумма / Сумма НДС / Сумма без НДС".
    return round(amount * rate / (100 + rate), 2) if rate > 0 else 0.0


def contract_flags(contract: dict, approvals: list[dict], today: datetime.date | None = None) -> dict:
    today = today or datetime.date.today()
    flags = {"overdue": False, "expiring": False, "approvals_open": False, "approvals_overdue": False}
    end = _date(contract.get("end_date"))
    closed = contract.get("status") in {"executed", "terminated", "archive"}
    if end and not _int(contract.get("indefinite")) and not closed:
        end_date = datetime.date.fromisoformat(end)
        horizon = max(_int(contract.get("notify_days")), 30)
        flags["overdue"] = end_date < today
        flags["expiring"] = today <= end_date <= today + datetime.timedelta(days=horizon)
    for item in approvals:
        if item.get("status") == "pending":
            flags["approvals_open"] = True
            due = _date(item.get("due_date"))
            if due and datetime.date.fromisoformat(due) < today:
                flags["approvals_overdue"] = True
    return flags


def access_level(actor: dict, contract: dict, access_rows: list[dict], approver_emails=()) -> str:
    """'edit', 'read' or '' — a contract with an access list is visible only to the people on it.
    The author, responsible and initiator always edit; approvers always at least read (they must see what they approve)."""
    if actor.get("role") == DIRECTOR_ROLE:
        return "edit"
    email = _text(actor.get("email")).lower()
    owners = {_text(contract.get(key)).lower() for key in ("created_by", "responsible_email", "initiator_email")} - {""}
    if not access_rows or (email and email in owners):
        return "edit"
    for row in access_rows:
        if _text(row.get("user")).lower() == email:
            return "edit" if row.get("level") == "edit" else "read"
    if email and email in {_text(a).lower() for a in approver_emails}:
        return "read"
    return ""


def _access_rows(c, contract_ids: list[int]) -> dict[int, list[dict]]:
    if not contract_ids:
        return {}
    c.execute(
        f"SELECT contract_id, data_json FROM cr_items WHERE section='access' AND contract_id IN ({','.join('?' * len(contract_ids))})",
        contract_ids,
    )
    result: dict[int, list[dict]] = {}
    for row in _rows(c):
        result.setdefault(row["contract_id"], []).append(_json(row["data_json"], {}))
    return result


def _approver_emails(c, contract_ids: list[int]) -> dict[int, set]:
    if not contract_ids:
        return {}
    c.execute(
        f"SELECT contract_id, approver_email FROM cr_approvals WHERE COALESCE(approver_email, '') <> '' AND contract_id IN ({','.join('?' * len(contract_ids))})",
        contract_ids,
    )
    result: dict[int, set] = {}
    for row in _rows(c):
        result.setdefault(row["contract_id"], set()).add(_text(row["approver_email"]).lower())
    return result


def _user(c, email: str) -> dict | None:
    email = _text(email, 200).lower()
    if not email:
        return None
    row = c.execute(
        "SELECT email, name, COALESCE(department, '') AS department, COALESCE(position, '') AS position FROM users WHERE LOWER(email)=? AND status='approved'",
        (email,),
    ).fetchone()
    return dict(row) if row else None


# Mail goes out in the background so a slow SMTP server never holds up the contract action.
_MAILER = ThreadPoolExecutor(max_workers=2, thread_name_prefix="cr-mail")


APPROVAL_LABELS = {"pending": ("ждёт решения", "#64748b", "#f1f5f9"), "approved": ("согласовано", "#15803d", "#dcfce7"),
                   "approved_with_notes": ("с замечаниями", "#b45309", "#fef3c7"), "rejected": ("отклонено", "#b91c1c", "#fee2e2")}
TONES = {"action": "#0f766e", "ok": "#15803d", "warn": "#b45309", "bad": "#b91c1c", "info": "#334155"}


def _money(value) -> str:
    return f"{_real(value):,.2f}".replace(",", " ").replace(".", ",")


def _ru_date(value) -> str:
    raw = _date(value)
    return datetime.date.fromisoformat(raw).strftime("%d.%m.%Y") if raw else ""


def contract_email_html(c: dict, parties: list[dict], approvals: list[dict], headline: str, lead: str, note: str = "", tone: str = "info", link: str = "") -> str:
    """Email-client-safe HTML (tables + inline styles, renders in Outlook/Exchange)."""
    e = lambda v: html.escape(str(v or ""))
    color = TONES.get(tone, TONES["info"])
    currency = "₽" if (c.get("currency") or "RUB") == "RUB" else e(c.get("currency"))
    amount = f"{_money(c.get('amount'))} {currency}" if _real(c.get("amount")) else ""
    if amount and _int(c.get("vat_enabled")):
        amount += f" (в т.ч. НДС {_money(c.get('vat_amount'))})"
    term = "бессрочный" if _int(c.get("indefinite")) else " — ".join(filter(None, [_ru_date(c.get("concluded_date")), _ru_date(c.get("end_date"))]))
    due = sorted(filter(None, (_date(a.get("due_date")) for a in approvals if a.get("status") == "pending")))
    party_labels = []
    for p in parties:
        role = p.get("role")
        party_labels.append(f"{p.get('short_name') or p.get('name')}{f' ({role})' if role else ''}")
    rows = [
        ("Договор", f"№ {c.get('number', '')}"), ("Тип", c.get("doc_type_name")),
        ("Контрагенты", "; ".join(party_labels)),
        ("Сумма", amount), ("Срок действия", term), ("Предмет", (c.get("subject") or "")[:400]),
        ("Ответственный", c.get("responsible")), ("Согласовать до", _ru_date(due[0]) if due else ""),
    ]
    details = "".join(
        f'<tr><td style="padding:6px 12px 6px 0;color:#64748b;font-size:13px;vertical-align:top;white-space:nowrap">{e(k)}</td>'
        f'<td style="padding:6px 0;color:#0f172a;font-size:14px;font-weight:600">{e(v)}</td></tr>'
        for k, v in rows if v
    )
    sheet = ""
    if approvals:
        lines = []
        for a in approvals:
            label, fg, bg = APPROVAL_LABELS.get(a.get("status"), APPROVAL_LABELS["pending"])
            who = e(a.get("approver")) + (f'<br><span style="color:#64748b;font-size:12px;font-weight:400">{e(a.get("position"))}</span>' if a.get("position") else "")
            comment = f'<div style="color:#475569;font-size:12px;margin-top:2px">«{e(a.get("comment"))}»</div>' if a.get("comment") else ""
            lines.append(
                f'<tr><td style="padding:8px 0;border-top:1px solid #e2e8f0;font-size:14px;font-weight:600;color:#0f172a">{who}{comment}</td>'
                f'<td style="padding:8px 0;border-top:1px solid #e2e8f0;text-align:right;vertical-align:top">'
                f'<span style="display:inline-block;padding:3px 10px;border-radius:12px;background:{bg};color:{fg};font-size:12px;font-weight:700">{label}</span></td></tr>'
            )
        done = sum(1 for a in approvals if a.get("status") in ("approved", "approved_with_notes"))
        sheet = (f'<p style="margin:22px 0 6px;font-size:12px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:#64748b">'
                 f'Лист согласования · {done} из {len(approvals)}</p><table width="100%" cellpadding="0" cellspacing="0" role="presentation">{"".join(lines)}</table>')
    note_html = (f'<div style="margin:16px 0 0;padding:12px 14px;border-left:3px solid {color};background:#f8fafc;color:#334155;font-size:14px">{e(note)}</div>') if note else ""
    button = (f'<table cellpadding="0" cellspacing="0" role="presentation" style="margin:24px 0 4px"><tr><td style="border-radius:8px;background:{color}">'
              f'<a href="{e(link)}" style="display:inline-block;padding:12px 22px;color:#ffffff;font-size:15px;font-weight:700;text-decoration:none">Открыть договор</a></td></tr></table>') if link else ""
    return f"""<!doctype html><html lang="ru"><body style="margin:0;padding:0;background:#f1f5f9">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="background:#f1f5f9;padding:24px 12px"><tr><td align="center">
<table width="600" cellpadding="0" cellspacing="0" role="presentation" style="max-width:600px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;font-family:Segoe UI,Arial,sans-serif">
<tr><td style="background:#0f172a;padding:14px 24px;color:#ffffff;font-size:15px;font-weight:700;letter-spacing:.02em">KORDA CRM <span style="color:#94a3b8;font-weight:400">· договоры</span></td></tr>
<tr><td style="height:4px;background:{color}"></td></tr>
<tr><td style="padding:24px 24px 8px">
<h1 style="margin:0 0 8px;font-size:22px;line-height:1.3;color:#0f172a">{e(headline)}</h1>
<p style="margin:0;color:#334155;font-size:15px;line-height:1.5">{e(lead)}</p>{note_html}
<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin-top:20px">{details}</table>
{sheet}{button}
</td></tr>
<tr><td style="padding:16px 24px 22px;color:#94a3b8;font-size:12px;border-top:1px solid #e2e8f0">Автоматическое уведомление Korda CRM. Отвечать на это письмо не нужно.</td></tr>
</table></td></tr></table></body></html>"""


def _send_contract_mail(emails: list[str], subject: str, headline: str, lead: str, note: str, tone: str, contract_id: int):
    link = f"{PUBLIC_BASE_URL}/app#cr={contract_id}" if PUBLIC_BASE_URL else ""
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        contract = _load_contract(c, contract_id) or {"number": ""}
        c.execute("SELECT p.name, p.short_name, pp.role FROM cr_contract_parties pp JOIN cr_counterparties p ON p.id=pp.counterparty_id WHERE pp.contract_id=? ORDER BY pp.id", (contract_id,))
        parties = _rows(c)
        c.execute("SELECT approver, position, status, comment, due_date FROM cr_approvals WHERE contract_id=? ORDER BY id", (contract_id,))
        approvals = _rows(c)
    finally:
        conn.close()
    page = contract_email_html(contract, parties, approvals, headline, lead, note, tone, link)
    text = f"{headline}\n\n{lead}\n" + (f"\n{note}\n" if note else "") + (f"\nОткрыть договор: {link}\n" if link else "") + "\n—\nKorda CRM, автоматическое уведомление."
    for email in emails:
        send_email_task(email, subject, text, page)


def _notify(emails, title: str, message: str, contract_id: int, skip: str = "", *, headline: str = "", note: str = "", tone: str = "info", subject: str = ""):
    recipients = sorted({_text(e).lower() for e in emails} - {"", _text(skip).lower()})
    for email in recipients:
        try:
            create_notification(title, message, user_email=email, category="contract", entity_type="cr_contract", entity_id=str(contract_id))
        except Exception:
            pass  # a failed bell notification must not break the contract action
    if recipients:
        _MAILER.submit(_send_contract_mail, recipients, subject or f"{title} — Korda CRM", headline or title, message, note, tone, contract_id)


CLOSED_STATUSES = {"executed", "terminated", "archive"}
MSK = datetime.timezone(datetime.timedelta(hours=3))


def contract_reminders(contracts: list[dict], approvals: list[dict], payments: list[dict], today: datetime.date) -> list[dict]:
    """Pure: reminders due today. `sent_on` makes each one unique in cr_reminder_log (date for daily, an anchor date for one-offs)."""
    by_id = {c["id"]: c for c in contracts if not _int(c.get("is_deleted")) and c.get("status") not in CLOSED_STATUSES}
    owners = lambda c: [c.get("created_by"), c.get("responsible_email"), c.get("initiator_email")]
    out = []
    for a in approvals:
        c = by_id.get(a["contract_id"])
        due = _date(a.get("due_date"))
        if not c or a.get("status") != "pending" or not due or not a.get("approver_email"):
            continue
        days = (today - datetime.date.fromisoformat(due)).days
        number = c["number"]
        if days == 0:
            out.append(dict(kind="appr_due_today", ref_id=a["id"], sent_on=today.isoformat(), to=[a["approver_email"]], contract_id=c["id"], tone="warn",
                            title="Срок согласования сегодня", headline="Сегодня последний день согласования",
                            message=f"Договор № {number} ждёт вашего решения — срок согласования сегодня.", subject=f"Сегодня срок согласования: договор № {number}"))
        elif days > 0:
            out.append(dict(kind="appr_overdue", ref_id=a["id"], sent_on=today.isoformat(), to=[a["approver_email"]], contract_id=c["id"], tone="bad",
                            title="Согласование просрочено", headline="Договор ждёт вашего решения",
                            message=f"Договор № {number} ждёт вашего решения: срок согласования истёк {days} дн. назад ({_ru_date(due)}).",
                            subject=f"Просрочено согласование: договор № {number}"))
            out.append(dict(kind="appr_overdue_owner", ref_id=a["id"], sent_on=due, to=owners(c), contract_id=c["id"], tone="warn",
                            title="Согласование просрочено", headline=f"{a.get('approver')}: срок согласования истёк",
                            message=f"{a.get('approver')} не принял(а) решение по договору № {number} в срок ({_ru_date(due)}).",
                            subject=f"Просрочено согласование ({a.get('approver')}): договор № {number}"))
    for c in by_id.values():
        end = _date(c.get("end_date"))
        if not end or _int(c.get("indefinite")):
            continue
        end_date = datetime.date.fromisoformat(end)
        notify_on = _date(c.get("notify_date"))
        if not notify_on and _int(c.get("notify_days")) > 0:
            notify_on = (end_date - datetime.timedelta(days=_int(c.get("notify_days")))).isoformat()
        if _int(c.get("notify_enabled")) and notify_on == today.isoformat():
            left = (end_date - today).days
            out.append(dict(kind="contract_ending", ref_id=c["id"], sent_on=end, to=owners(c), contract_id=c["id"], tone="warn",
                            title="Договор скоро закончится", headline=f"До окончания договора {left} дн.",
                            message=f"Договор № {c['number']} заканчивается {_ru_date(end)}. Проверьте пролонгацию или подготовьте закрытие.",
                            subject=f"Заканчивается {_ru_date(end)}: договор № {c['number']}"))
        if end_date < today and c.get("status") == "active":
            out.append(dict(kind="contract_expired", ref_id=c["id"], sent_on=end, to=owners(c), contract_id=c["id"], tone="bad",
                            title="Срок договора истёк", headline="Срок договора истёк",
                            message=f"Договор № {c['number']} закончился {_ru_date(end)}, но в CRM он всё ещё «Действует». Обновите статус или оформите пролонгацию.",
                            subject=f"Истёк срок: договор № {c['number']}"))
    for p in payments:
        c = by_id.get(p["contract_id"])
        plan = _date(p.get("plan_date"))
        if not c or not plan or _real(p.get("plan_amount")) <= 0 or _real(p.get("fact_amount")) > 0 or _date(p.get("fact_date")):
            continue
        if datetime.date.fromisoformat(plan) < today:
            out.append(dict(kind="payment_overdue", ref_id=p["id"], sent_on=plan, to=owners(c), contract_id=c["id"], tone="bad",
                            title="Платёж просрочен", headline="Платёж по графику не поступил",
                            message=f"По договору № {c['number']} ожидался платёж {_money(p.get('plan_amount'))} ₽ до {_ru_date(plan)} ({p.get('kind') or 'платёж'}), факт не отмечен.",
                            subject=f"Просрочен платёж: договор № {c['number']}"))
    return out


def run_contract_reminders(now: datetime.datetime | None = None) -> int:
    """Hourly job: send due reminders once; only during the working day in Moscow."""
    now = now or datetime.datetime.now(MSK)
    if not 9 <= now.hour < 20:
        return 0
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        contracts = _rows(c.execute("SELECT id, number, status, is_deleted, end_date, indefinite, notify_enabled, notify_days, notify_date, created_by, responsible_email, initiator_email FROM cr_contracts WHERE is_deleted=0"))
        approvals = _rows(c.execute("SELECT id, contract_id, approver, approver_email, due_date, status FROM cr_approvals WHERE status='pending' AND COALESCE(due_date, '') <> ''"))
        payments = [{"id": r["id"], "contract_id": r["contract_id"], **_json(r["data_json"], {})} for r in _rows(c.execute("SELECT id, contract_id, data_json FROM cr_items WHERE section='payments'"))]
        sent = 0
        for item in contract_reminders(contracts, approvals, payments, now.date()):
            if c.execute("SELECT 1 FROM cr_reminder_log WHERE kind=? AND ref_id=? AND sent_on=?", (item["kind"], item["ref_id"], item["sent_on"])).fetchone():
                continue
            c.execute("INSERT INTO cr_reminder_log (kind, ref_id, sent_on, created_at) VALUES (?, ?, ?, ?)", (item["kind"], item["ref_id"], item["sent_on"], int(time.time())))
            conn.commit()
            _notify(item["to"], item["title"], item["message"], item["contract_id"], headline=item["headline"], tone=item["tone"], subject=item["subject"])
            sent += 1
    finally:
        conn.close()
    return sent


def _contract_payload(contract: dict) -> dict:
    amount = _real(contract.get("amount"))
    vat_amount = _real(contract.get("vat_amount")) if _int(contract.get("vat_enabled")) else 0.0
    contract["amount_without_vat"] = round(amount - vat_amount, 2)
    contract["custom"] = _json(contract.pop("custom_json", "{}"), {})
    return contract


def _load_contract(c, contract_id: int) -> dict | None:
    c.execute(
        """
        SELECT k.*, t.name AS doc_type_name, f.name AS folder_name
        FROM cr_contracts k
        LEFT JOIN cr_doc_types t ON t.id = k.doc_type_id
        LEFT JOIN cr_folders f ON f.id = k.folder_id
        WHERE k.id=?
        """,
        (contract_id,),
    )
    row = c.fetchone()
    return _contract_payload(dict(row)) if row else None


def _check_access(c, actor: dict, contract_id: int, need: str = "edit") -> str:
    """Returns an error code or '' when the actor may read/edit the contract."""
    contract = _load_contract(c, contract_id)
    if not contract:
        return "not_found"
    level = access_level(actor, contract, _access_rows(c, [contract_id]).get(contract_id, []), _approver_emails(c, [contract_id]).get(contract_id, ()))
    if not level or (need == "edit" and level != "edit"):
        return "forbidden"
    return ""


def _contract_id_of(c, table: str, row_id: int) -> int:
    row = c.execute(f"SELECT contract_id FROM {table} WHERE id=?", (row_id,)).fetchone()
    return _int(row["contract_id"]) if row else 0


def _edit_guard(request: Request, table: str = "", row_id: int = 0, contract_id: int = 0, action: str = "update"):
    """Common guard for card edits: permission + per-contract access. Returns (actor, error_dict)."""
    actor = _actor(request, action)
    if not actor:
        return None, {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        if table:
            contract_id = _contract_id_of(c, table, row_id)
        error = _check_access(c, actor, contract_id, "edit")
    finally:
        conn.close()
    if error:
        return None, {"error": error, "message": "Нет прав на изменение этого договора." if error == "forbidden" else "Договор не найден."}
    return actor, None


# ---------- folders ----------

@router.get("/api/cr/meta")
def registry_meta(request: Request):
    actor = _actor(request)
    if not actor:
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        c.execute("SELECT id, name, sort_order FROM cr_folders ORDER BY sort_order, name")
        folders = _rows(c)
        c.execute("SELECT id, folder_id, is_deleted, created_by, responsible_email, initiator_email FROM cr_contracts")
        contracts = _rows(c)
        access = _access_rows(c, [row["id"] for row in contracts])
        approvers = _approver_emails(c, [row["id"] for row in contracts])
    finally:
        conn.close()
    counts, total, deleted = {}, 0, 0
    for row in contracts:
        if not access_level(actor, row, access.get(row["id"], []), approvers.get(row["id"], ())):
            continue
        if row["is_deleted"]:
            deleted += 1
            continue
        total += 1
        counts[row["folder_id"]] = counts.get(row["folder_id"], 0) + 1
    for folder in folders:
        folder["count"] = counts.get(folder["id"], 0)
    return {"folders": folders, "total": total, "deleted": deleted}


@router.post("/api/cr/folders")
def create_folder(request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    name = _text(payload.get("name"), 120)
    if not name:
        return {"error": "name_required", "message": "Укажи название папки."}
    conn = get_connection()
    try:
        c = conn.cursor()
        c.execute("INSERT INTO cr_folders (name, sort_order, created_at) VALUES (?, ?, ?)", (name, _int(payload.get("sort_order")) or 100, int(time.time())))
        folder_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": folder_id}


@router.put("/api/cr/folders/{folder_id}")
def rename_folder(folder_id: int, request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    name = _text(payload.get("name"), 120)
    if not name:
        return {"error": "name_required", "message": "Укажи название папки."}
    conn = get_connection()
    try:
        conn.execute("UPDATE cr_folders SET name=? WHERE id=?", (name, folder_id))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.delete("/api/cr/folders/{folder_id}")
def delete_folder(folder_id: int, request: Request):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    conn = get_connection()
    try:
        # Contracts stay; they just move to "Все" (no folder).
        conn.execute("UPDATE cr_contracts SET folder_id=0 WHERE folder_id=?", (folder_id,))
        conn.execute("DELETE FROM cr_folders WHERE id=?", (folder_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


# ---------- document types (auto-numbering) ----------

def _doc_type_values(payload: dict) -> tuple:
    return (
        _text(payload.get("name"), 300),
        _text(payload.get("prefix"), 40),
        max(0, _int(payload.get("counter"))),
        max(0, min(12, _int(payload.get("digits")))),
        _text(payload.get("postfix"), 40),
        1 if _int(payload.get("add_year")) else 0,
        _int(payload.get("counterparty_id")),
    )


@router.get("/api/cr/doc_types")
def list_doc_types(request: Request):
    if not _actor(request):
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        c.execute(
            """
            SELECT t.*, COALESCE(p.short_name, p.name, '') AS counterparty_name
            FROM cr_doc_types t LEFT JOIN cr_counterparties p ON p.id = t.counterparty_id
            ORDER BY t.name
            """
        )
        items = _rows(c)
    finally:
        conn.close()
    for item in items:
        item["next_number"] = format_contract_number(item, _int(item.get("counter")) + 1)
    return items


@router.post("/api/cr/doc_types")
def create_doc_type(request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    values = _doc_type_values(payload)
    if not values[0]:
        return {"error": "name_required", "message": "Укажи наименование типа документа."}
    now = int(time.time())
    conn = get_connection()
    try:
        c = conn.cursor()
        if c.execute("SELECT 1 FROM cr_doc_types WHERE LOWER(name)=LOWER(?) AND counterparty_id=?", (values[0], values[6])).fetchone():
            return {"error": "duplicate", "message": "Такой тип документа уже есть. Выбери его в таблице и нажми «Сохранить»."}
        c.execute(
            "INSERT INTO cr_doc_types (name, prefix, counter, digits, postfix, add_year, counterparty_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (*values, now, now),
        )
        type_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": type_id}


@router.put("/api/cr/doc_types/{type_id}")
def update_doc_type(type_id: int, request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    values = _doc_type_values(payload)
    if not values[0]:
        return {"error": "name_required", "message": "Укажи наименование типа документа."}
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE cr_doc_types SET name=?, prefix=?, counter=?, digits=?, postfix=?, add_year=?, counterparty_id=?, updated_at=? WHERE id=?",
            (*values, int(time.time()), type_id),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.delete("/api/cr/doc_types/{type_id}")
def delete_doc_type(type_id: int, request: Request):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        used = conn.execute("SELECT COUNT(*) AS n FROM cr_contracts WHERE doc_type_id=?", (type_id,)).fetchone()["n"]
        if used:
            return {"error": "in_use", "message": f"Тип используется в {used} договорах, удалить нельзя."}
        conn.execute("DELETE FROM cr_doc_types WHERE id=?", (type_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


# ---------- custom parameters ----------

@router.get("/api/cr/params")
def list_params(request: Request):
    if not _actor(request):
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        items = _rows(conn.execute("SELECT * FROM cr_param_defs ORDER BY sort_order, id"))
    finally:
        conn.close()
    return items


@router.post("/api/cr/params")
def create_param(request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    name = _text(payload.get("name"), 120)
    field_type = _text(payload.get("field_type"), 20)
    if not name:
        return {"error": "name_required", "message": "Укажи название параметра."}
    if field_type not in PARAM_TYPES:
        field_type = "text"
    conn = get_connection()
    try:
        c = conn.cursor()
        c.execute(
            "INSERT INTO cr_param_defs (name, field_type, options, sort_order, created_at) VALUES (?, ?, ?, ?, ?)",
            (name, field_type, _text(payload.get("options"), 2000), 100, int(time.time())),
        )
        param_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": param_id}


@router.delete("/api/cr/params/{param_id}")
def delete_param(param_id: int, request: Request):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    conn = get_connection()
    try:
        conn.execute("DELETE FROM cr_param_defs WHERE id=?", (param_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


# ---------- contracts ----------

@router.get("/api/cr/contracts")
def list_contracts(
    request: Request,
    folder: str = "all",
    period: str = "all",
    date_from: str = "",
    date_to: str = "",
    q: str = "",
    files_q: str = "",
    mine_approvals: int = 0,
    status: str = "",
):
    actor = _actor(request)
    if not actor:
        return {"error": "forbidden"}
    where, params = [], []
    if folder == "deleted":
        where.append("k.is_deleted=1")
    else:
        where.append("k.is_deleted=0")
        if folder not in ("", "all"):
            where.append("k.folder_id=?")
            params.append(_int(folder))
    if status in CONTRACT_STATUSES:
        where.append("k.status=?")
        params.append(status)
    if period == "year":
        where.append("k.created_date >= ?")
        params.append((datetime.date.today() - datetime.timedelta(days=365)).isoformat())
    elif period == "range":
        if _date(date_from):
            where.append("k.created_date >= ?")
            params.append(_date(date_from))
        if _date(date_to):
            where.append("k.created_date <= ?")
            params.append(_date(date_to))
    files_needle = _text(files_q, 200).lower()
    if files_needle:
        where.append("k.id IN (SELECT contract_id FROM cr_contract_files WHERE LOWER(filename) LIKE ? OR LOWER(title) LIKE ? OR LOWER(content_text) LIKE ?)")
        params.extend([f"%{files_needle}%"] * 3)
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        c.execute(
            f"""
            SELECT k.*, t.name AS doc_type_name, f.name AS folder_name
            FROM cr_contracts k
            LEFT JOIN cr_doc_types t ON t.id = k.doc_type_id
            LEFT JOIN cr_folders f ON f.id = k.folder_id
            WHERE {' AND '.join(where)}
            ORDER BY k.id DESC
            """,
            params,
        )
        contracts = [_contract_payload(row) for row in _rows(c)]
        access = _access_rows(c, [row["id"] for row in contracts])
        approvers = _approver_emails(c, [row["id"] for row in contracts])
        contracts = [row for row in contracts if access_level(actor, row, access.get(row["id"], []), approvers.get(row["id"], ()))]
        ids = [row["id"] for row in contracts] or [0]
        marks = ",".join("?" * len(ids))
        c.execute(
            f"""
            SELECT pp.contract_id, pp.role, COALESCE(NULLIF(p.short_name, ''), p.name) AS name, p.inn, p.is_own
            FROM cr_contract_parties pp JOIN cr_counterparties p ON p.id = pp.counterparty_id
            WHERE pp.contract_id IN ({marks}) ORDER BY pp.id
            """,
            ids,
        )
        parties = {}
        for row in _rows(c):
            parties.setdefault(row["contract_id"], []).append(row)
        c.execute(f"SELECT contract_id, status, due_date, approver, approver_email FROM cr_approvals WHERE contract_id IN ({marks})", ids)
        approvals = {}
        for row in _rows(c):
            approvals.setdefault(row["contract_id"], []).append(row)
    finally:
        conn.close()
    needle = _text(q, 200).lower()
    me = {_text(actor.get("name")).lower(), _text(actor.get("email")).lower()} - {""}
    result = []
    for contract in contracts:
        contract_approvals = approvals.get(contract["id"], [])
        contract["parties"] = parties.get(contract["id"], [])
        contract["flags"] = contract_flags(contract, contract_approvals)
        if mine_approvals and not any(a["status"] == "pending" and (_text(a["approver_email"]).lower() in me or (not a["approver_email"] and _text(a["approver"]).lower() in me)) for a in contract_approvals):
            continue
        if needle:
            haystack = " ".join(
                [str(contract.get(key) or "") for key in ("number", "extra_number", "incoming_number", "gov_reg_number", "subject", "responsible", "doc_type_name", "category")]
                + [f"{p['name']} {p['inn']}" for p in contract["parties"]]
            ).lower()
            if needle not in haystack:
                continue
        result.append(contract)
    return result


@router.post("/api/cr/contracts")
def create_contract(request: Request, payload: dict = Body(...)):
    actor = _actor(request, "create")
    if not actor:
        return {"error": "forbidden"}
    type_id = _int(payload.get("doc_type_id"))
    number = _text(payload.get("number"), 120)
    now = int(time.time())
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        doc_type = None
        seq_no = 0
        if type_id:
            c.execute("SELECT * FROM cr_doc_types WHERE id=? FOR UPDATE", (type_id,))
            row = c.fetchone()
            if not row:
                return {"error": "doc_type_not_found", "message": "Тип документа не найден."}
            doc_type = dict(row)
        # The running number belongs to our organization (shared by all kinds); old per-type counters remain for types without one.
        org_id = _int(payload.get("org_id")) or _int((doc_type or {}).get("counterparty_id"))
        org = None
        if org_id:
            org = c.execute("SELECT id, contract_counter FROM cr_counterparties WHERE id=? AND is_own=1 FOR UPDATE", (org_id,)).fetchone()
            if not org:
                return {"error": "org_not_found", "message": "Выбери нашу организацию."}
        last = _int(org["contract_counter"]) if org else _int((doc_type or {}).get("counter"))
        if payload.get("random"):
            number = f"{(doc_type or {}).get('prefix') or ''}{random.randint(100000, 999999)}"
        elif doc_type and not _int(payload.get("no_autonumber")) and (not number or number == format_contract_number(doc_type, last + 1)):
            seq_no = last + 1
            number = format_contract_number(doc_type, seq_no)
            if org:
                c.execute("UPDATE cr_counterparties SET contract_counter=?, updated_at=? WHERE id=?", (seq_no, now, org_id))
            else:
                c.execute("UPDATE cr_doc_types SET counter=?, updated_at=? WHERE id=?", (seq_no, now, type_id))
        if not number:
            return {"error": "number_required", "message": "Выбери тип документа или укажи номер."}
        c.execute(
            """
            INSERT INTO cr_contracts (doc_type_id, folder_id, number, seq_no, created_date, currency, kind, vat_rate, status, responsible, responsible_email, created_by, updated_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'RUB', 'other', 20, 'draft', ?, ?, ?, ?, ?, ?)
            """,
            (type_id, _int(payload.get("folder_id")), number, seq_no, datetime.date.today().isoformat(), _text(actor.get("name"), 200), _text(actor.get("email")).lower(), actor.get("email", ""), actor.get("email", ""), now, now),
        )
        contract_id = c.lastrowid
        if org_id:
            c.execute(
                "INSERT INTO cr_contract_parties (contract_id, counterparty_id, role, auto_mailing, created_at) VALUES (?, ?, ?, 0, ?)",
                (contract_id, org_id, "Наша организация", now),
            )
        # The most specific template for this organization and kind fills the approval sheet.
        template = c.execute(
            """
            SELECT rows_json FROM cr_approval_templates
            WHERE (org_id IN (?, 0) AND doc_type_id IN (?, 0)) AND (org_id > 0 OR doc_type_id > 0)
            ORDER BY (org_id > 0)::int + (doc_type_id > 0)::int DESC, id LIMIT 1
            """,
            (org_id, type_id),
        ).fetchone()
        auto_approvers = [person for item in _json(template["rows_json"] if template else "[]", []) if (person := _insert_approval(c, contract_id, item, actor))]
        conn.commit()
    finally:
        conn.close()
    audit_log("cr_contract_created", actor_email=actor.get("email", ""), actor_name=actor.get("name", ""), entity_type="cr_contract", entity_id=str(contract_id), details={"number": number})
    return {"status": "success", "id": contract_id, "number": number, "approvers": len(auto_approvers)}


@router.get("/api/cr/contracts/{contract_id}")
def get_contract(contract_id: int, request: Request):
    actor = _actor(request)
    if not actor:
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        contract = _load_contract(c, contract_id)
        if not contract:
            return {"error": "not_found"}
        level = access_level(actor, contract, _access_rows(c, [contract_id]).get(contract_id, []), _approver_emails(c, [contract_id]).get(contract_id, ()))
        if not level:
            return {"error": "forbidden", "message": "У тебя нет доступа к этому договору."}
        c.execute(
            """
            SELECT pp.*, p.name, p.short_name, p.inn, p.kpp, p.legal_address
            FROM cr_contract_parties pp JOIN cr_counterparties p ON p.id = pp.counterparty_id
            WHERE pp.contract_id=? ORDER BY pp.id
            """,
            (contract_id,),
        )
        contract["parties"] = _rows(c)
        c.execute("SELECT * FROM cr_approvals WHERE contract_id=? ORDER BY id", (contract_id,))
        contract["approvals"] = _rows(c)
        c.execute("SELECT id, contract_id, item_id, title, section, filename, file_url, size_bytes, uploaded_by, created_at FROM cr_contract_files WHERE contract_id=? ORDER BY id DESC", (contract_id,))
        contract["files"] = _rows(c)
        c.execute("SELECT id, section, data_json, created_by, created_at FROM cr_items WHERE contract_id=? ORDER BY id", (contract_id,))
        items: dict[str, list] = {section: [] for section in ITEM_SECTIONS}
        for row in _rows(c):
            items.setdefault(row["section"], []).append({"id": row["id"], "created_by": row["created_by"], "created_at": row["created_at"], **_json(row["data_json"], {})})
        contract["items"] = items
    finally:
        conn.close()
    contract["flags"] = contract_flags(contract, contract["approvals"])
    contract["access_level"] = level
    return contract


@router.put("/api/cr/contracts/{contract_id}")
def update_contract(contract_id: int, request: Request, payload: dict = Body(...)):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    values = {}
    for key, raw in payload.items():
        if key in DATE_FIELDS:
            values[key] = _date(raw)
        elif key in CONTRACT_TEXT_FIELDS:
            values[key] = _text(raw)
        elif key in CONTRACT_INT_FIELDS:
            values[key] = _int(raw)
        elif key in CONTRACT_REAL_FIELDS:
            values[key] = _real(raw)
    if "custom" in payload:
        values["custom_json"] = json.dumps(_clean_data(payload.get("custom")), ensure_ascii=False)
    if "kind" in values and values["kind"] not in KINDS:
        values["kind"] = "other"
    if "status" in values and values["status"] not in CONTRACT_STATUSES:
        values["status"] = "draft"
    if "number" in values and not values["number"]:
        return {"error": "number_required", "message": "Номер договора не может быть пустым."}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        for role in ("responsible", "initiator"):
            key = f"{role}_email"
            if key in payload:
                email = _text(payload.get(key), 200).lower()
                person = _user(c, email)
                if email and not person:
                    return {"error": "user_not_found", "message": "Выбери сотрудника из списка."}
                values[key] = email
                values[role] = person["name"] if person else ""
        current = _load_contract(c, contract_id)
        merged = {**current, **values}
        if _int(merged.get("vat_enabled")) and not _int(merged.get("vat_manual")):
            values["vat_amount"] = _vat(_real(merged.get("amount")), _real(merged.get("vat_rate")))
        values["updated_by"] = actor.get("email", "")
        values["updated_at"] = int(time.time())
        assignments = ", ".join(f"{key}=?" for key in values)
        c.execute(f"UPDATE cr_contracts SET {assignments} WHERE id=?", (*values.values(), contract_id))
        conn.commit()
        contract = _load_contract(c, contract_id)
    finally:
        conn.close()
    return {"status": "success", "contract": contract}


@router.delete("/api/cr/contracts/{contract_id}")
def delete_contract(contract_id: int, request: Request):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    conn = get_connection()
    try:
        conn.execute("UPDATE cr_contracts SET is_deleted=1, updated_at=?, updated_by=? WHERE id=?", (int(time.time()), actor.get("email", ""), contract_id))
        conn.commit()
    finally:
        conn.close()
    audit_log("cr_contract_deleted", actor_email=actor.get("email", ""), actor_name=actor.get("name", ""), entity_type="cr_contract", entity_id=str(contract_id))
    return {"status": "success"}


@router.post("/api/cr/contracts/{contract_id}/restore")
def restore_contract(contract_id: int, request: Request):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    conn = get_connection()
    try:
        conn.execute("UPDATE cr_contracts SET is_deleted=0, updated_at=?, updated_by=? WHERE id=?", (int(time.time()), actor.get("email", ""), contract_id))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.post("/api/cr/contracts/{contract_id}/copy")
def copy_contract(contract_id: int, request: Request):
    actor = _actor(request, "create")
    if not actor:
        return {"error": "forbidden"}
    now = int(time.time())
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        error = _check_access(c, actor, contract_id, "read")
        if error:
            return {"error": error}
        source = _load_contract(c, contract_id)
        skip = {"id", "doc_type_name", "folder_name", "amount_without_vat", "is_deleted", "created_at", "updated_at", "created_by", "updated_by", "seq_no", "signed", "signed_date", "custom"}
        data = {k: v for k, v in source.items() if k not in skip}
        data.update(
            number=f"{source['number']} (копия)", status="draft", custom_json=json.dumps(source.get("custom") or {}, ensure_ascii=False),
            created_date=datetime.date.today().isoformat(), created_by=actor.get("email", ""), updated_by=actor.get("email", ""), created_at=now, updated_at=now,
        )
        c.execute(f"INSERT INTO cr_contracts ({', '.join(data)}) VALUES ({', '.join('?' * len(data))})", tuple(data.values()))
        new_id = c.lastrowid
        c.execute(
            "INSERT INTO cr_contract_parties (contract_id, counterparty_id, role, auto_mailing, created_at) SELECT ?, counterparty_id, role, auto_mailing, ? FROM cr_contract_parties WHERE contract_id=?",
            (new_id, now, contract_id),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": new_id}


# ---------- card section rows ----------

@router.post("/api/cr/contracts/{contract_id}/items")
def add_item(contract_id: int, request: Request, payload: dict = Body(...)):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    section = _text(payload.get("section"), 40)
    if section not in ITEM_SECTIONS:
        return {"error": "invalid_section"}
    data = _clean_data(payload.get("data"))
    if section == "access":
        data = {"user": _text(data.get("user"), 200).lower(), "level": "edit" if data.get("level") == "edit" else "read"}
        if not data["user"]:
            return {"error": "user_required", "message": "Выбери пользователя."}
    now = int(time.time())
    conn = get_connection()
    try:
        c = conn.cursor()
        c.execute(
            "INSERT INTO cr_items (contract_id, section, data_json, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
            (contract_id, section, json.dumps(data, ensure_ascii=False), actor.get("name") or actor.get("email", ""), now, now),
        )
        item_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    if section == "tasks" and data.get("assignee"):
        task = _text(data.get("title"), 200) or "без названия"
        due = _ru_date(data.get("due"))
        _notify([data["assignee"]], "Задача по договору", f"{actor.get('name', 'Коллега')} поставил(а) вам задачу: «{task}»{f', срок — {due}' if due else ''}.", contract_id,
                skip=actor.get("email", ""), headline="Вам поставлена задача", tone="action", subject=f"Задача по договору: {task}")
    return {"status": "success", "id": item_id}


@router.put("/api/cr/items/{item_id}")
def update_item(item_id: int, request: Request, payload: dict = Body(...)):
    _actor_, error = _edit_guard(request, "cr_items", item_id)
    if error:
        return error
    conn = get_connection(row_factory=True)
    try:
        row = conn.execute("SELECT section FROM cr_items WHERE id=?", (item_id,)).fetchone()
        data = _clean_data(payload.get("data"))
        if row and row["section"] == "access":
            data = {"user": _text(data.get("user"), 200).lower(), "level": "edit" if data.get("level") == "edit" else "read"}
        conn.execute("UPDATE cr_items SET data_json=?, updated_at=? WHERE id=?", (json.dumps(data, ensure_ascii=False), int(time.time()), item_id))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.delete("/api/cr/items/{item_id}")
def delete_item(item_id: int, request: Request):
    _actor_, error = _edit_guard(request, "cr_items", item_id)
    if error:
        return error
    conn = get_connection()
    try:
        conn.execute("DELETE FROM cr_items WHERE id=?", (item_id,))
        # Keep the file itself: it moves to «файлы без строки» instead of disappearing with the row.
        conn.execute("UPDATE cr_contract_files SET item_id=0 WHERE item_id=?", (item_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


# ---------- parties ----------

@router.post("/api/cr/contracts/{contract_id}/parties")
def add_party(contract_id: int, request: Request, payload: dict = Body(...)):
    _actor_, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    counterparty_id = _int(payload.get("counterparty_id"))
    if not counterparty_id:
        return {"error": "counterparty_required", "message": "Выбери контрагента."}
    conn = get_connection()
    try:
        c = conn.cursor()
        c.execute(
            "INSERT INTO cr_contract_parties (contract_id, counterparty_id, role, auto_mailing, created_at) VALUES (?, ?, ?, ?, ?)",
            (contract_id, counterparty_id, _text(payload.get("role"), 120), 1 if _int(payload.get("auto_mailing")) else 0, int(time.time())),
        )
        party_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": party_id}


@router.put("/api/cr/parties/{party_id}")
def update_party(party_id: int, request: Request, payload: dict = Body(...)):
    _actor_, error = _edit_guard(request, "cr_contract_parties", party_id)
    if error:
        return error
    conn = get_connection()
    try:
        conn.execute(
            "UPDATE cr_contract_parties SET role=?, auto_mailing=? WHERE id=?",
            (_text(payload.get("role"), 120), 1 if _int(payload.get("auto_mailing")) else 0, party_id),
        )
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.delete("/api/cr/parties/{party_id}")
def delete_party(party_id: int, request: Request):
    _actor_, error = _edit_guard(request, "cr_contract_parties", party_id)
    if error:
        return error
    conn = get_connection()
    try:
        conn.execute("DELETE FROM cr_contract_parties WHERE id=?", (party_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


# ---------- approvals ----------

def _insert_approval(c, contract_id: int, row: dict, actor: dict) -> dict | None:
    """Approvers are real users: name, department and position come from their profile in «Доступы»."""
    person = _user(c, row.get("approver_email"))
    if not person:
        return None
    c.execute(
        "INSERT INTO cr_approvals (contract_id, approver, approver_email, department, position, status, due_date, comment, created_by, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?, '', ?, ?)",
        (contract_id, person["name"], person["email"].lower(), person["department"], person["position"], _date(row.get("due_date")), actor.get("email", ""), int(time.time())),
    )
    return person


def _mark_on_approval(c, contract_id: int) -> None:
    c.execute("UPDATE cr_contracts SET status='approval' WHERE id=? AND status IN ('draft', 'approved')", (contract_id,))


@router.post("/api/cr/contracts/{contract_id}/approvals")
def add_approval(contract_id: int, request: Request, payload: dict = Body(...)):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        person = _insert_approval(c, contract_id, payload, actor)
        if not person:
            return {"error": "approver_required", "message": "Выбери согласующего из списка сотрудников."}
        approval_id = c.lastrowid
        _mark_on_approval(c, contract_id)
        number = _load_contract(c, contract_id)["number"]
        conn.commit()
    finally:
        conn.close()
    due = _date(payload.get("due_date"))
    due_text = datetime.date.fromisoformat(due).strftime("%d.%m.%Y") if due else ""
    _notify([person["email"]], "Договор на согласование", f"{actor.get('name', 'Коллега')} добавил(а) вас согласующим договора № {number}{f'. Срок — до {due_text}' if due_text else ''}.",
            contract_id, skip=actor.get("email", ""), headline="Требуется ваше согласование", tone="action",
            subject=f"На согласование: договор № {number}")
    return {"status": "success", "id": approval_id}


@router.put("/api/cr/approvals/{approval_id}")
def decide_approval(approval_id: int, request: Request, payload: dict = Body(...)):
    actor = require_approved_user(request)
    if not actor:
        return {"error": "forbidden"}
    status = _text(payload.get("status"), 40)
    if status not in APPROVAL_STATUSES:
        return {"error": "invalid_status"}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        approval = c.execute("SELECT * FROM cr_approvals WHERE id=?", (approval_id,)).fetchone()
        if not approval:
            return {"error": "not_found"}
        approval = dict(approval)
        is_director = actor.get("role") == DIRECTOR_ROLE
        if not is_director and _text(approval.get("approver_email")).lower() != _text(actor.get("email")).lower():
            return {"error": "forbidden", "message": "Решение принимает сам согласующий или директор."}
        c.execute(
            "UPDATE cr_approvals SET status=?, comment=?, decided_at=? WHERE id=?",
            (status, _text(payload.get("comment"), 2000), 0 if status == "pending" else int(time.time()), approval_id),
        )
        pending = c.execute("SELECT COUNT(*) AS n FROM cr_approvals WHERE contract_id=? AND status IN ('pending', 'rejected')", (approval["contract_id"],)).fetchone()["n"]
        # The contract status follows the approval sheet: all approved -> «Согласован», reopened -> back to «На согласовании».
        if pending:
            c.execute("UPDATE cr_contracts SET status='approval' WHERE id=? AND status='approved'", (approval["contract_id"],))
        else:
            c.execute("UPDATE cr_contracts SET status='approved' WHERE id=? AND status IN ('draft', 'approval')", (approval["contract_id"],))
        contract = _load_contract(c, approval["contract_id"])
        sheet = _rows(c.execute("SELECT approver, approver_email, status FROM cr_approvals WHERE contract_id=? AND COALESCE(approver_email, '') <> '' ORDER BY id", (approval["contract_id"],)))
        approver_emails = [row["approver_email"] for row in sheet]
        others_pending = [row["approver_email"] for row in sheet if row["status"] == "pending"]
        conn.commit()
    finally:
        conn.close()
    if status != "pending":
        who = approval.get("approver") or actor.get("name", "")
        if is_director and _text(approval.get("approver_email")).lower() != _text(actor.get("email")).lower():
            who = f"{actor.get('name', 'Директор')} (за {approval.get('approver')})"
        label = {"approved": "согласовано", "approved_with_notes": "согласовано с замечаниями", "rejected": "отклонено"}[status]
        comment = _text(payload.get("comment"), 300)
        number = contract["number"]
        owners = [contract.get("created_by"), contract.get("responsible_email"), contract.get("initiator_email")]
        tone = {"approved": "ok", "approved_with_notes": "warn", "rejected": "bad"}[status]
        _notify(owners, "Решение по договору", f"Договор № {number}: {who} — {label}.", contract["id"], skip=actor.get("email", ""),
                headline=f"{who}: {label}", note=f"Комментарий: {comment}" if comment else "", tone=tone,
                subject=f"Договор № {number}: {label} ({approval.get('approver')})")
        if status == "rejected" and others_pending:
            _notify(others_pending, "Согласование остановлено", f"Договор № {number} отклонён ({who}) и возвращён на доработку. Пока его можно не согласовывать.",
                    contract["id"], skip=actor.get("email", ""), headline="Согласование остановлено", tone="bad",
                    note=f"Причина: {comment}" if comment else "", subject=f"Договор № {number} отклонён — согласование остановлено")
        if status != "rejected" and not pending:
            names = ", ".join(row["approver"] for row in sheet)
            _notify(owners + approver_emails, "Договор согласован", f"Договор № {number} согласовали все согласующие из листа согласования ({len(sheet)}): {names}.", contract["id"],
                    headline=f"Согласовали все согласующие из листа ({len(sheet)})", note=f"Лист согласования: {names}", tone="ok", subject=f"Договор № {number} согласован")
    audit_log("cr_approval_decided", actor_email=actor.get("email", ""), actor_name=actor.get("name", ""), entity_type="cr_approval", entity_id=str(approval_id), details={"status": status})
    return {"status": "success"}


@router.post("/api/cr/contracts/{contract_id}/send_for_approval")
def send_for_approval(contract_id: int, request: Request):
    """Approvers filled in automatically on a draft are notified only when the author sends the contract."""
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        emails = [row["approver_email"] for row in _rows(c.execute("SELECT approver_email FROM cr_approvals WHERE contract_id=? AND status='pending' AND COALESCE(approver_email, '') <> ''", (contract_id,)))]
        if not emails:
            return {"error": "no_approvers", "message": "Сначала добавь согласующих."}
        _mark_on_approval(c, contract_id)
        number = _load_contract(c, contract_id)["number"]
        conn.commit()
    finally:
        conn.close()
    _notify(emails, "Договор на согласование", f"{actor.get('name', 'Коллега')} отправил(а) вам на согласование договор № {number}.", contract_id,
            skip=actor.get("email", ""), headline="Требуется ваше согласование", tone="action", subject=f"На согласование: договор № {number}")
    return {"status": "success", "count": len(emails)}


@router.delete("/api/cr/approvals/{approval_id}")
def delete_approval(approval_id: int, request: Request):
    _actor_, error = _edit_guard(request, "cr_approvals", approval_id)
    if error:
        return error
    conn = get_connection()
    try:
        conn.execute("DELETE FROM cr_approvals WHERE id=?", (approval_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.get("/api/cr/approvals/report")
def approvals_report(request: Request, date_from: str = "", date_to: str = "", approver_email: str = "", pending: int = 0):
    """Decisions made by one approver (or everyone, for the director) within a date range, with comments.
    pending=1: contracts still waiting for the approver's decision, oldest deadline first, dates ignored."""
    actor = require_approved_user(request)
    if not actor:
        return {"error": "forbidden"}
    email = _text(approver_email, 200).lower()
    if actor.get("role") != DIRECTOR_ROLE:
        email = _text(actor.get("email")).lower()
    where, params = (["a.status = 'pending'"] if pending else ["a.status <> 'pending'", "a.decided_at > 0"]) + ["k.is_deleted=0"], []
    if email:
        where.append("LOWER(a.approver_email)=?")
        params.append(email)
    if pending:
        date_from = date_to = ""
    if _date(date_from):
        where.append("a.decided_at >= ?")
        params.append(int(datetime.datetime.fromisoformat(_date(date_from)).replace(tzinfo=MSK).timestamp()))
    if _date(date_to):
        where.append("a.decided_at < ?")
        params.append(int((datetime.datetime.fromisoformat(_date(date_to)) + datetime.timedelta(days=1)).replace(tzinfo=MSK).timestamp()))
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        rows = _rows(c.execute(
            f"""
            SELECT a.id, a.contract_id, a.approver, a.approver_email, a.status, a.comment, a.decided_at, a.due_date, a.created_at,
                   k.number, k.subject, k.amount, k.initiator, k.responsible, t.name AS doc_type_name
            FROM cr_approvals a
            JOIN cr_contracts k ON k.id = a.contract_id
            LEFT JOIN cr_doc_types t ON t.id = k.doc_type_id
            WHERE {' AND '.join(where)}
            ORDER BY {"CASE WHEN COALESCE(a.due_date, '') = '' THEN 1 ELSE 0 END, a.due_date, a.created_at" if pending else "a.decided_at DESC"}
            """,
            params,
        ))
        ids = sorted({row["contract_id"] for row in rows}) or [0]
        parties = {}
        for row in _rows(c.execute(
            f"""
            SELECT pp.contract_id, COALESCE(NULLIF(p.short_name, ''), p.name) AS name, p.is_own
            FROM cr_contract_parties pp JOIN cr_counterparties p ON p.id = pp.counterparty_id
            WHERE pp.contract_id IN ({",".join("?" * len(ids))}) ORDER BY pp.id
            """,
            ids,
        )):
            parties.setdefault(row["contract_id"], []).append(row)
    finally:
        conn.close()
    for row in rows:
        own = parties.get(row["contract_id"], [])
        row["organizations"] = [p["name"] for p in own if _int(p["is_own"])]
        row["counterparties"] = [p["name"] for p in own if not _int(p["is_own"])]
    return rows


@router.get("/api/cr/approval_templates")
def list_approval_templates(request: Request):
    if not _actor(request):
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        items = _rows(conn.execute("SELECT * FROM cr_approval_templates ORDER BY name"))
    finally:
        conn.close()
    for item in items:
        item["rows"] = _json(item.pop("rows_json"), [])
    return items


@router.post("/api/cr/approval_templates")
def create_approval_template(request: Request, payload: dict = Body(...)):
    actor = _actor(request, "update")
    if not actor:
        return {"error": "forbidden"}
    name = _text(payload.get("name"), 200)
    if not name:
        return {"error": "name_required", "message": "Укажи название шаблона."}
    template_id = _int(payload.get("id"))
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        if isinstance(payload.get("emails"), list):
            # Built in the template editor: approvers picked from users, in the given order.
            source = []
            for email in payload["emails"]:
                person = _user(c, email)
                if person and all(row["approver_email"] != person["email"].lower() for row in source):
                    source.append({"approver": person["name"], "approver_email": person["email"].lower(), "department": person["department"], "position": person["position"]})
        else:
            source = _rows(c.execute("SELECT approver, approver_email, department, position FROM cr_approvals WHERE contract_id=? AND COALESCE(approver_email, '') <> '' ORDER BY id", (_int(payload.get("contract_id")),)))
        if not source:
            return {"error": "empty", "message": "Добавь в шаблон хотя бы одного сотрудника."}
        org_id, doc_type_id = _int(payload.get("org_id")), _int(payload.get("doc_type_id"))
        if template_id:
            c.execute("UPDATE cr_approval_templates SET name=?, rows_json=?, org_id=?, doc_type_id=? WHERE id=?", (name, json.dumps(source, ensure_ascii=False), org_id, doc_type_id, template_id))
        else:
            c.execute(
                "INSERT INTO cr_approval_templates (name, rows_json, org_id, doc_type_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (name, json.dumps(source, ensure_ascii=False), org_id, doc_type_id, actor.get("email", ""), int(time.time())),
            )
            template_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": template_id}


@router.delete("/api/cr/approval_templates/{template_id}")
def delete_approval_template(template_id: int, request: Request):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    conn = get_connection()
    try:
        conn.execute("DELETE FROM cr_approval_templates WHERE id=?", (template_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.post("/api/cr/contracts/{contract_id}/approvals/apply_template")
def apply_approval_template(contract_id: int, request: Request, payload: dict = Body(...)):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        row = c.execute("SELECT rows_json FROM cr_approval_templates WHERE id=?", (_int(payload.get("template_id")),)).fetchone()
        if not row:
            return {"error": "not_found", "message": "Шаблон не найден."}
        added = [person for item in _json(row["rows_json"], []) if (person := _insert_approval(c, contract_id, {**item, "due_date": payload.get("due_date")}, actor))]
        if added:
            _mark_on_approval(c, contract_id)
        number = _load_contract(c, contract_id)["number"]
        conn.commit()
    finally:
        conn.close()
    _notify([p["email"] for p in added], "Договор на согласование", f"{actor.get('name', 'Коллега')} добавил(а) вас согласующим договора № {number}.", contract_id,
            skip=actor.get("email", ""), headline="Требуется ваше согласование", tone="action", subject=f"На согласование: договор № {number}")
    return {"status": "success", "count": len(added)}


# ---------- files ----------

def _extract_file_text(path: str, filename: str) -> str:
    # PostgreSQL text cannot hold NUL bytes, and scanned PDFs often produce them.
    return _extract_raw_file_text(path, filename).replace("\x00", "")


def _extract_raw_file_text(path: str, filename: str) -> str:
    ext = os.path.splitext(filename)[1].lower()
    try:
        if ext in {".txt", ".csv", ".md"}:
            return _read_text_file(path)[:200000]
        if ext == ".docx":
            return _extract_docx_text(path)[:200000]
        if ext == ".pdf":
            return (_extract_pdf_text(path)[0] or "")[:200000]
    except Exception:
        return ""
    return ""


@router.post("/api/cr/contracts/{contract_id}/files")
async def upload_contract_file(contract_id: int, request: Request, file: UploadFile = File(...), title: str = Form(""), section: str = Form("files"), item_id: int = Form(0)):
    actor, error = _edit_guard(request, contract_id=contract_id)
    if error:
        return error
    data = await file.read()
    if not data:
        return {"error": "empty_file", "message": "Файл пустой."}
    if len(data) > MAX_FILE_BYTES:
        return {"error": "file_too_large", "message": "Файл больше 25 МБ."}
    original = os.path.basename(file.filename or "file")[:180] or "file"
    safe = re.sub(r"[^\w.\-]+", "_", original, flags=re.UNICODE).strip("._") or "file"
    folder = os.path.join(FILES_DIR, str(contract_id))
    os.makedirs(folder, exist_ok=True)
    stored = f"{secrets.token_hex(6)}_{safe}"
    path = os.path.join(folder, stored)
    with open(path, "wb") as handle:
        handle.write(data)
    content_text = _extract_file_text(path, original)
    conn = get_connection()
    try:
        c = conn.cursor()
        c.execute(
            "INSERT INTO cr_contract_files (contract_id, item_id, title, section, filename, file_url, size_bytes, uploaded_by, created_at, content_text) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (contract_id, max(0, item_id), _text(title, 300), section if section in ITEM_SECTIONS - {"access"} else "files", original, f"/uploads/contract_registry/{contract_id}/{stored}", len(data), actor.get("name") or actor.get("email", ""), int(time.time()), content_text),
        )
        file_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": file_id, "indexed": bool(content_text)}


@router.delete("/api/cr/files/{file_id}")
def delete_contract_file(file_id: int, request: Request):
    _actor_, error = _edit_guard(request, "cr_contract_files", file_id)
    if error:
        return error
    conn = get_connection(row_factory=True)
    try:
        row = conn.execute("SELECT file_url FROM cr_contract_files WHERE id=?", (file_id,)).fetchone()
        conn.execute("DELETE FROM cr_contract_files WHERE id=?", (file_id,))
        conn.commit()
    finally:
        conn.close()
    if row and str(row["file_url"]).startswith("/uploads/contract_registry/"):
        path = os.path.normpath(os.path.join(BASE_DIR, row["file_url"].lstrip("/")))
        if path.startswith(FILES_DIR) and os.path.isfile(path):
            os.remove(path)
    return {"status": "success"}


# ---------- counterparties ----------

def _counterparty_values(payload: dict) -> dict:
    values = {key: _text(payload.get(key), 1000) for key in COUNTERPARTY_FIELDS}
    values["inn"] = re.sub(r"\D+", "", values["inn"])[:12]
    values["is_own"] = 1 if _int(payload.get("is_own")) else 0
    if values["legal_form"] not in LEGAL_FORMS:
        values["legal_form"] = "ul"
    if values["legal_form"] == "foreign":
        values["inn"] = ""
    elif values["legal_form"] != "ul":
        values["kpp"] = ""
    return values


def _counterparty_error(values: dict) -> dict | None:
    if not values["name"]:
        return {"error": "name_required", "message": "Укажи наименование или ФИО контрагента."}
    need = LEGAL_FORMS[values["legal_form"]]
    if values["inn"] and len(values["inn"]) not in (10, 12):
        return {"error": "inn_invalid", "message": "ИНН должен содержать 10 или 12 цифр."}
    if values["inn"] and need and len(values["inn"]) != need:
        return {"error": "inn_invalid", "message": f"ИНН {'организации' if need == 10 else 'ИП и физлица'} — {need} цифр."}
    return None


@router.get("/api/cr/counterparties")
def list_counterparties(request: Request, q: str = ""):
    if not _actor(request):
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        c.execute(
            """
            SELECT p.*, (SELECT COUNT(DISTINCT pp.contract_id) FROM cr_contract_parties pp JOIN cr_contracts k ON k.id = pp.contract_id AND k.is_deleted=0 WHERE pp.counterparty_id = p.id) AS contracts_count
            FROM cr_counterparties p ORDER BY p.is_own DESC, p.name
            """
        )
        items = _rows(c)
    finally:
        conn.close()
    needle = _text(q, 200).lower()
    if needle:
        items = [item for item in items if needle in f"{item['name']} {item['short_name']} {item['inn']} {item['ogrn']}".lower()]
    return items


def lookup_by_inn(inn: str) -> dict:
    """INN lookup provider. Today: DaData (KORDA_DADATA_TOKEN). Without a token it is a stub that asks for manual entry."""
    result = _lookup_company_by_inn(inn)
    if result.get("status") == "integration_not_configured":
        return {"error": "integration_not_configured", "message": "Поиск по ИНН пока не подключён (нужен API-ключ сервиса). Заполни карточку вручную."}
    messages = {"inn_required": "Введи ИНН.", "inn_invalid": "ИНН должен содержать 10 или 12 цифр.", "not_found": "Организация с таким ИНН не найдена."}
    if result.get("error"):
        return {"error": result["error"], "message": messages.get(result["error"], "Сервис поиска по ИНН не ответил. Попробуй позже.")}
    client = result["client"]
    return {
        "status": "success",
        "counterparty": {
            "name": client.get("name", ""),
            "short_name": client.get("name", ""),
            "inn": client.get("inn", ""),
            "kpp": client.get("kpp", ""),
            "ogrn": client.get("ogrn", ""),
            "legal_address": client.get("legal_address", ""),
            "director": client.get("contact", ""),
            "status": client.get("status", ""),
        },
    }


@router.get("/api/cr/counterparties/lookup")
def lookup_counterparty(request: Request, inn: str = ""):
    if not _actor(request):
        return {"error": "forbidden"}
    return lookup_by_inn(inn)


@router.post("/api/cr/counterparties")
def create_counterparty(request: Request, payload: dict = Body(...)):
    actor = _actor(request, "create")
    if not actor:
        return {"error": "forbidden"}
    values = _counterparty_values(payload)
    error = _counterparty_error(values)
    if error:
        return error
    now = int(time.time())
    conn = get_connection(row_factory=True)
    try:
        c = conn.cursor()
        if values["inn"]:
            # Same INN is a duplicate unless both sides name different KPPs (branches of one company).
            existing = c.execute("SELECT id FROM cr_counterparties WHERE inn=? AND (kpp=? OR COALESCE(kpp, '')='' OR ?='')", (values["inn"], values["kpp"], values["kpp"])).fetchone()
            if existing:
                return {"error": "duplicate", "message": "Такой контрагент уже есть в справочнике (тот же ИНН и КПП).", "id": existing["id"]}
        values.update(created_by=actor.get("email", ""), created_at=now, updated_at=now)
        c.execute(f"INSERT INTO cr_counterparties ({', '.join(values)}) VALUES ({', '.join('?' * len(values))})", tuple(values.values()))
        counterparty_id = c.lastrowid
        conn.commit()
    finally:
        conn.close()
    return {"status": "success", "id": counterparty_id}


@router.put("/api/cr/counterparties/{counterparty_id}")
def update_counterparty(counterparty_id: int, request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    values = _counterparty_values(payload)
    error = _counterparty_error(values)
    if error:
        return error
    values["updated_at"] = int(time.time())
    conn = get_connection()
    try:
        conn.execute(f"UPDATE cr_counterparties SET {', '.join(f'{k}=?' for k in values)} WHERE id=?", (*values.values(), counterparty_id))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.put("/api/cr/counterparties/{counterparty_id}/counter")
def set_contract_counter(counterparty_id: int, request: Request, payload: dict = Body(...)):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    conn = get_connection()
    try:
        conn.execute("UPDATE cr_counterparties SET contract_counter=?, updated_at=? WHERE id=? AND is_own=1",
                     (max(0, _int(payload.get("counter"))), int(time.time()), counterparty_id))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}


@router.delete("/api/cr/counterparties/{counterparty_id}")
def delete_counterparty(counterparty_id: int, request: Request):
    if not _actor(request, "update"):
        return {"error": "forbidden"}
    conn = get_connection(row_factory=True)
    try:
        used = conn.execute("SELECT COUNT(*) AS n FROM cr_contract_parties WHERE counterparty_id=?", (counterparty_id,)).fetchone()["n"]
        if used:
            return {"error": "in_use", "message": f"Контрагент указан в {used} договорах, удалить нельзя."}
        conn.execute("DELETE FROM cr_counterparties WHERE id=?", (counterparty_id,))
        conn.commit()
    finally:
        conn.close()
    return {"status": "success"}
