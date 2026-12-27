// Реестр договоров и справочник контрагентов (API /api/cr/*).
const crState = {
    folder: 'all',
    period: 'all',
    statusFilter: '',
    mineApprovals: false,
    filesQuery: '',
    columnFilters: {},
    meta: { folders: [], total: 0, deleted: 0 },
    contracts: [],
    selectedId: 0,
    checked: new Set(),
    docTypes: [],
    counterparties: [],
    users: [],
    params: [],
    card: null,
    cardSection: 'main',
    mainTab: 'subject',
    cardDirty: false,
};
let crSearchTimer = null;

const CR_ROLES = ['Заказчик', 'Исполнитель', 'Поставщик', 'Покупатель', 'Подрядчик', 'Арендодатель', 'Арендатор', 'Займодавец', 'Заёмщик', 'Лизингодатель', 'Лизингополучатель', 'Наша организация', 'Другое'];
const CR_SIGNING_METHODS = ['', 'Бумажный оригинал', 'ЭДО', 'Скан-копия', 'Почта России', 'Курьер'];
const CR_ORIGINAL_STATUSES = ['', 'Оригинал у нас', 'Оригинал у контрагента', 'Ожидаем оригинал', 'Только скан'];
const CR_APPROVAL_LABELS = { pending: 'В процессе', approved: 'Согласовано', approved_with_notes: 'Согласовано с замечаниями', rejected: 'Отклонено' };
const CR_STATUSES = { draft: 'Черновик', approval: 'На согласовании', approved: 'Согласован', active: 'Действует', executed: 'Исполнен', terminated: 'Расторгнут', archive: 'Архив' };
const CR_MAIN_TABS = [
    ['subject', 'Предмет договора'], ['note', 'Примечание'], ['basis', 'Основание'],
    ['prepayment_terms', 'Предоплата и выполн. работ'], ['closing_info', 'Закрытие договора'], ['object_info', 'Объект'],
    ['insurance_info', 'Страхование'], ['owner_approval', 'Согласование с собственником'],
];

// Разделы карточки, которые хранятся строками (cr_items). [ключ, подпись, тип, варианты]
const CR_ITEM_SECTIONS = {
    payments: { title: 'Платежи и неустойка', totals: ['plan_amount', 'fact_amount'], cols: [
        ['kind', 'Вид', 'select', ['Платёж', 'Предоплата', 'Аванс', 'Окончательный расчёт', 'Неустойка', 'Штраф', 'Пени', 'Возврат']],
        ['direction', 'Направление', 'select', ['Входящий', 'Исходящий']],
        ['plan_date', 'Дата (план)', 'date'], ['plan_amount', 'Сумма (план)', 'money'],
        ['fact_date', 'Дата (факт)', 'date'], ['fact_amount', 'Сумма (факт)', 'money'],
        ['doc', 'Платёжный документ', 'text'], ['note', 'Примечание', 'text']] },
    specs: { title: 'Документы/Спецификации', totals: ['amount'], cols: [
        ['kind', 'Вид документа', 'select', ['Спецификация', 'Приложение', 'Счёт', 'Акт', 'УПД', 'Товарная накладная', 'Счёт-фактура', 'Другое']],
        ['number', 'Номер', 'text'], ['date', 'Дата', 'date'], ['amount', 'Сумма', 'money'],
        ['status', 'Статус', 'select', ['Черновик', 'На подписании', 'Подписан', 'Аннулирован']], ['note', 'Примечание', 'text']] },
    stages: { title: 'Этапы и виды работ', totals: ['amount'], cols: [
        ['name', 'Этап', 'text'], ['work_type', 'Вид работ', 'text'], ['plan_start', 'Начало (план)', 'date'],
        ['plan_end', 'Окончание (план)', 'date'], ['fact_end', 'Окончание (факт)', 'date'], ['amount', 'Стоимость', 'money'],
        ['responsible', 'Ответственный', 'useremail'], ['status', 'Статус', 'select', ['Не начат', 'В работе', 'Выполнен', 'Приостановлен']]] },
    court: { title: 'Судебные дела', totals: ['claim_amount'], cols: [
        ['case_no', '№ дела', 'text'], ['court', 'Суд', 'text'], ['our_role', 'Наша роль', 'select', ['Истец', 'Ответчик', 'Третье лицо']],
        ['subject', 'Предмет спора', 'text'], ['claim_amount', 'Сумма иска', 'money'], ['filed', 'Дата подачи', 'date'],
        ['next_hearing', 'Следующее заседание', 'date'],
        ['status', 'Статус', 'select', ['Подготовка', 'В производстве', 'Решение вынесено', 'Обжалуется', 'Исполнено', 'Закрыто']], ['result', 'Результат', 'text']] },
    claims: { title: 'Претензии', totals: ['amount'], cols: [
        ['number', 'Номер', 'text'], ['date', 'Дата', 'date'], ['direction', 'Направление', 'select', ['Исходящая', 'Входящая']],
        ['amount', 'Сумма требований', 'money'], ['answer_due', 'Срок ответа', 'date'],
        ['status', 'Статус', 'select', ['Направлена', 'Получена', 'Удовлетворена', 'Частично удовлетворена', 'Отклонена']], ['content', 'Суть претензии', 'text']] },
    other: { title: 'Прочее', cols: [['name', 'Наименование', 'text'], ['value', 'Значение', 'text'], ['note', 'Примечание', 'text']] },
    supplements: { title: 'Доп. соглашения', totals: ['amount_change'], cols: [
        ['number', 'Номер', 'text'], ['date', 'Дата', 'date'], ['subject', 'Предмет', 'text'], ['amount_change', 'Изменение суммы', 'money'],
        ['new_end_date', 'Новая дата окончания', 'date'], ['signed', 'Подписано', 'select', ['Нет', 'Да']]] },
    subcontracts: { title: 'Субподряды', totals: ['amount'], cols: [
        ['contractor', 'Субподрядчик', 'text'], ['contract_no', '№ договора', 'text'], ['date', 'Дата', 'date'], ['amount', 'Сумма', 'money'],
        ['end_date', 'Срок', 'date'], ['status', 'Статус', 'select', ['Действует', 'Исполнен', 'Расторгнут']]] },
    tasks: { title: 'Задачи', cols: [
        ['title', 'Задача', 'text'], ['assignee', 'Исполнитель', 'useremail'], ['due', 'Срок', 'date'],
        ['status', 'Статус', 'select', ['Новая', 'В работе', 'Выполнена', 'Отменена']], ['result', 'Результат', 'text']] },
    costs: { title: 'Затраты', totals: ['amount'], cols: [
        ['article', 'Статья затрат', 'text'], ['date', 'Дата', 'date'], ['amount', 'Сумма', 'money'], ['counterparty', 'Получатель', 'text'], ['note', 'Примечание', 'text']] },
    letters: { title: 'Письма', cols: [
        ['direction', 'Направление', 'select', ['Исходящее', 'Входящее']], ['number', 'Номер', 'text'], ['date', 'Дата', 'date'],
        ['correspondent', 'Корреспондент', 'text'], ['subject', 'Тема', 'text'], ['status', 'Статус', 'select', ['Зарегистрировано', 'Отправлено', 'Получено', 'Получен ответ']]] },
    access: { title: 'Права доступа', cols: [
        ['user', 'Пользователь', 'useremail'], ['level', 'Доступ', 'select', [['read', 'Только просмотр'], ['edit', 'Просмотр и изменение']]]] },
    movements: { title: 'Движения', cols: [
        ['date', 'Дата', 'date'], ['item', 'Что передано', 'select', ['Оригинал договора', 'Копия договора', 'Доп. соглашение', 'Акт', 'Другое']],
        ['from', 'Откуда / от кого', 'text'], ['to', 'Куда / кому', 'text'], ['handed_by', 'Передал', 'useremail'], ['received_by', 'Принял', 'text'], ['note', 'Примечание', 'text']] },
    poa: { title: 'Доверенности', cols: [
        ['number', 'Номер', 'text'], ['issue_date', 'Дата выдачи', 'date'], ['valid_to', 'Действует до', 'date'], ['attorney', 'Доверенное лицо', 'text'], ['powers', 'Полномочия', 'text']] },
    passes: { title: 'Пропуска', cols: [
        ['person', 'ФИО', 'text'], ['organization', 'Организация', 'text'], ['vehicle', 'Автомобиль / госномер', 'text'],
        ['valid_from', 'Действует с', 'date'], ['valid_to', 'Действует по', 'date'], ['object', 'Объект', 'text']] },
};

// In the order information is entered: card, parties, the contract file, specs, approval, then everything later.
const CR_SECTIONS = [
    ['main', 'Основные'], ['parties', 'Контрагенты'], ['files', 'Файлы'], ['specs', 'Документы/Спецификации'],
    ['approvals', 'Согласования'], ['supplements', 'Доп. соглашения'], ['subcontracts', 'Субподряды'],
    ['payments', 'Платежи и неустойка'], ['court', 'Судебные дела'], ['claims', 'Претензии'], ['stages', 'Этапы и виды работ'],
    ['tasks', 'Задачи'], ['costs', 'Затраты'], ['letters', 'Письма'], ['movements', 'Движения'],
    ['poa', 'Доверенности'], ['passes', 'Пропуска'], ['other', 'Прочее'], ['access', 'Права доступа'],
];
const CR_HIDDEN_KEY = 'korda_cr_hidden_sections';

// Line icons in the same style as the sidebar (stroke, currentColor) — no emoji.
const CR_ICON_PATHS = {
    folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    trash: '<path d="M4 7h16"/><path d="M10 11v6M14 11v6"/><path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12"/><path d="M9 7V4h6v3"/>',
    inbox: '<path d="M4 13h4l2 3h4l2-3h4"/><path d="M4 13l2-8h12l2 8v6H4z"/><path d="M12 3v7M9 7l3 3 3-3"/>',
    outbox: '<path d="M4 13h4l2 3h4l2-3h4"/><path d="M4 13l2-8h3M15 5h3l2 8v6H4z"/><path d="M12 11V3M9 6l3-3 3 3"/>',
    building: '<path d="M4 21V5l8-3 8 3v16"/><path d="M9 21v-5h6v5"/><path d="M8 8h.01M12 8h.01M16 8h.01M8 12h.01M12 12h.01M16 12h.01"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
    archive: '<path d="M3 4h18v4H3z"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8"/><path d="M10 12h4"/>',
    clip: '<path d="M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/>',
};
const crIcon = name => `<svg class="cr-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CR_ICON_PATHS[name] || ''}</svg>`;

const crEsc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const crMoney = value => Number(value || 0).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const crDate = value => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
    return match ? `${match[3]}.${match[2]}.${match[1]}` : '';
};
const crFail = res => !res || res.error;
const crErrorText = (res, fallback) => (res && (res.message || res.error)) || fallback;
const crToday = () => new Date().toISOString().slice(0, 10);

function crHiddenSections() {
    try { return new Set(JSON.parse(localStorage.getItem(CR_HIDDEN_KEY) || '[]')); } catch (e) { return new Set(); }
}

// ---------- modal ----------

function crModal(title, bodyHtml, footerHtml = '', options = {}) {
    const overlay = document.createElement('div');
    overlay.className = 'cr-modal-overlay';
    overlay.innerHTML = `
        <div class="cr-modal ${options.wide ? 'cr-modal--wide' : ''} ${options.full ? 'cr-modal--full' : ''}" role="dialog" aria-modal="true">
            <div class="cr-modal-head"><h2>${crEsc(title)}</h2><button type="button" class="cr-modal-close" aria-label="Закрыть">✕</button></div>
            <div class="cr-modal-body">${bodyHtml}</div>
            ${footerHtml ? `<div class="cr-modal-foot">${footerHtml}</div>` : ''}
        </div>`;
    const close = () => {
        if (options.onClose && options.onClose() === false) return;
        overlay.remove();
    };
    overlay.querySelector('.cr-modal-close').onclick = close;
    overlay.addEventListener('mousedown', event => { if (event.target === overlay) close(); });
    overlay.closeModal = () => overlay.remove();
    overlay.requestClose = close;
    document.body.appendChild(overlay);
    return overlay;
}

function crPromptName(title, initial = '') {
    return new Promise(resolve => {
        const modal = crModal(title, `<input class="cr-input" id="crPromptInput" value="${crEsc(initial)}" maxlength="500">`,
            `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button><button class="btn-primary" type="button" data-act="ok">Сохранить</button>`);
        const input = modal.querySelector('#crPromptInput');
        const finish = value => { modal.closeModal(); resolve(value); };
        modal.querySelector('[data-act="cancel"]').onclick = () => finish(null);
        modal.querySelector('[data-act="ok"]').onclick = () => finish(input.value.trim());
        input.addEventListener('keydown', event => { if (event.key === 'Enter') finish(input.value.trim()); });
        input.focus();
    });
}

function crPromptText(title, initial = '') {
    return new Promise(resolve => {
        const modal = crModal(title, `<textarea class="cr-input cr-comment-input" id="crPromptText" rows="8" maxlength="2000" placeholder="Напиши комментарий. Enter — новая строка.">${crEsc(initial)}</textarea>`,
            `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button><button class="btn-primary" type="button" data-act="ok">Сохранить</button>`, { wide: true });
        const input = modal.querySelector('#crPromptText');
        const finish = value => { modal.closeModal(); resolve(value); };
        modal.querySelector('[data-act="cancel"]').onclick = () => finish(null);
        modal.querySelector('[data-act="ok"]').onclick = () => finish(input.value.trim());
        input.focus();
    });
}

function crChoose(title, label, options) {
    return new Promise(resolve => {
        const modal = crModal(title, `<label class="cr-form-label">${crEsc(label)}<select class="cr-input" id="crChooseSelect">${options.map(([v, t]) => `<option value="${crEsc(v)}">${crEsc(t)}</option>`).join('')}</select></label>`,
            `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button><button class="btn-primary" type="button" data-act="ok">Применить</button>`);
        modal.querySelector('[data-act="cancel"]').onclick = () => { modal.closeModal(); resolve(null); };
        modal.querySelector('[data-act="ok"]').onclick = () => { const v = modal.querySelector('#crChooseSelect').value; modal.closeModal(); resolve(v); };
    });
}

// ---------- registry ----------

async function renderContractRegistry() {
    await Promise.all([crLoadMeta(), crLoadContracts()]);
    const match = /^#cr=(\d+)$/.exec(location.hash || '');
    if (match) {
        history.replaceState(null, '', location.pathname + location.search);
        crOpenView(Number(match[1]));
    }
}

async function crLoadMeta() {
    const res = await apiCall('/cr/meta');
    if (crFail(res)) return;
    crState.meta = res;
    crRenderFolders();
}

function crRenderFolders() {
    const list = document.getElementById('crFolderList');
    if (!list) return;
    const items = [
        { key: 'all', name: 'Все', count: crState.meta.total },
        { key: 'deleted', name: 'Удалённые', count: crState.meta.deleted },
        ...crState.meta.folders.map(folder => ({ key: String(folder.id), name: folder.name, count: folder.count })),
    ];
    list.innerHTML = items.map(item => `
        <li class="${String(crState.folder) === item.key ? 'active' : ''}" onclick="crSelectFolder('${item.key}')">
            <span class="cr-folder-icon">${crIcon(item.key === 'deleted' ? 'trash' : 'folder')}</span>
            <span class="cr-folder-name">${crEsc(item.name)}</span>
            <span class="cr-folder-count">${item.count}</span>
        </li>`).join('');
    const deleteBtn = document.getElementById('crDeleteBtn');
    if (deleteBtn) deleteBtn.textContent = crState.folder === 'deleted' ? 'Восстановить' : 'Удалить';
}

function crSelectFolder(key) {
    if (crState.mineApprovals) crToggleMine(false);
    crState.folder = key;
    crState.selectedId = 0;
    crState.checked.clear();
    crRenderFolders();
    crLoadContracts();
}

function crSetPeriod(value) {
    crState.period = value;
    const radio = document.querySelector(`input[name="crPeriod"][value="${value}"]`);
    if (radio) radio.checked = true;
    crLoadContracts();
}

function crScheduleSearch() {
    clearTimeout(crSearchTimer);
    crSearchTimer = setTimeout(crLoadContracts, 250);
}

function crSetStatusFilter(value) {
    crState.statusFilter = value;
    crLoadContracts();
}

function crToggleMine(on = !crState.mineApprovals) {
    crState.mineApprovals = on;
    const btn = document.getElementById('crMineBtn');
    if (btn) {
        btn.classList.toggle('cr-btn-active', on);
        btn.textContent = on ? '× Показать все договоры' : 'Мои согл.';
    }
    crLoadContracts();
}

function crToggleFileSearch() {
    const input = document.getElementById('crFilesSearch');
    if (!input) return;
    const show = input.hidden;
    input.hidden = !show;
    document.getElementById('crFilesBtn')?.classList.toggle('cr-btn-active', show);
    if (show) input.focus();
    else if (input.value) { input.value = ''; crState.filesQuery = ''; crLoadContracts(); }
}

function crSetFilesQuery(value) {
    crState.filesQuery = value.trim();
    crScheduleSearch();
}

async function crLoadContracts() {
    const params = new URLSearchParams({ folder: crState.folder, period: crState.period });
    if (crState.period === 'range') {
        params.set('date_from', document.getElementById('crDateFrom')?.value || '');
        params.set('date_to', document.getElementById('crDateTo')?.value || '');
    }
    const query = document.getElementById('crSearch')?.value.trim();
    if (query) params.set('q', query);
    if (crState.statusFilter) params.set('status', crState.statusFilter);
    if (crState.mineApprovals) params.set('mine_approvals', '1');
    if (crState.filesQuery) params.set('files_q', crState.filesQuery);
    const res = await apiCall(`/cr/contracts?${params}`);
    if (crFail(res)) return;
    crState.contracts = res;
    crRenderTable();
}

function crRowClass(contract) {
    const flags = contract.flags || {};
    if (flags.overdue) return 'cr-row--overdue';
    if (flags.approvals_overdue) return 'cr-row--appr-overdue';
    if (flags.expiring) return 'cr-row--expiring';
    if (flags.approvals_open) return 'cr-row--appr-open';
    return '';
}

// Колонки реестра: [ключ фильтра, функция значения для фильтра]
const CR_COLUMNS = [
    ['index', null], ['number', c => c.number], ['seq_no', c => c.seq_no || ''], ['extra_number', c => c.extra_number],
    ['incoming_number', c => c.incoming_number], ['gov_reg_number', c => c.gov_reg_number], ['flagged', null],
    ['status', c => CR_STATUSES[c.status] || ''], ['doc_type_name', c => c.doc_type_name],
    ['organizations', c => crOwnParties(c, true).map(p => p.name).join(' ')],
    ['parties', c => crOwnParties(c, false).map(p => `${p.name} ${p.inn || ''}`).join(' ')],
    ['created_date', c => crDate(c.created_date)], ['concluded_date', c => crDate(c.concluded_date)],
    ['end_date', c => c.indefinite ? 'бессрочный' : crDate(c.end_date)], ['amount', c => crMoney(c.amount)], ['vat', null],
    ['vat_rate', null], ['vat_amount', null], ['amount_without_vat', null],
    ['responsible', c => c.responsible], ['initiator', c => c.initiator], ['original_status', c => c.original_status],
];
// How each column looks: [ключ, заголовок, ячейка (html), значение для сортировки, css-класс]
const crText = value => String(value ?? '');
const CR_COLUMN_VIEW = Object.fromEntries([
    ['index', '№', (c, i) => i + 1, null],
    ['number', 'Номер', c => `<strong>${crEsc(c.number)}</strong>`, c => c.number],
    ['seq_no', 'Порядк. номер', c => c.seq_no || '', c => Number(c.seq_no || 0) || null],
    ['extra_number', 'Доп. номер', c => crEsc(c.extra_number), c => c.extra_number],
    ['incoming_number', 'Входящий номер', c => crEsc(c.incoming_number), c => c.incoming_number],
    ['gov_reg_number', 'Номер гос. регистрации', c => crEsc(c.gov_reg_number), c => c.gov_reg_number],
    ['flagged', 'Отметка', c => `<input type="checkbox" ${crState.checked.has(c.id) ? 'checked' : ''} onclick="event.stopPropagation(); crToggleCheck(${c.id}, this.checked)">`, null],
    ['status', 'Статус', c => `<span class="cr-pill cr-pill--${crEsc(c.status)}">${CR_STATUSES[c.status] || ''}</span>`, c => CR_STATUSES[c.status] || ''],
    ['doc_type_name', 'Тип документа', c => crEsc(c.doc_type_name), c => c.doc_type_name, 'cr-wrap'],
    ['organizations', 'Организация', c => crOwnParties(c, true).map(p => crEsc(p.name)).join('<br>'), c => crOwnParties(c, true).map(p => p.name).join(' '), 'cr-wrap'],
    ['parties', 'Контрагенты', c => crOwnParties(c, false).map(p => crEsc(p.name)).join('<br>'), c => crOwnParties(c, false).map(p => p.name).join(' '), 'cr-wrap'],
    ['created_date', 'Дата создания', c => crDate(c.created_date), c => c.created_date],
    ['concluded_date', 'Дата заключения', c => crDate(c.concluded_date), c => c.concluded_date],
    ['end_date', 'Дата окончания', c => c.indefinite ? 'бессрочный' : crDate(c.end_date), c => c.indefinite ? '9999-12-31' : c.end_date],
    ['amount', 'Сумма', c => crMoney(c.amount), c => Number(c.amount || 0), 'cr-num'],
    ['vat', 'НДС', c => c.vat_enabled ? '✓' : '', null],
    ['vat_rate', '% НДС', c => c.vat_enabled ? Number(c.vat_rate || 0) : '', c => c.vat_enabled ? Number(c.vat_rate || 0) : null, 'cr-num'],
    ['vat_amount', 'Сумма НДС', c => crMoney(c.vat_enabled ? c.vat_amount : 0), c => c.vat_enabled ? Number(c.vat_amount || 0) : 0, 'cr-num'],
    ['amount_without_vat', 'Сумма без НДС', c => crMoney(c.amount_without_vat), c => Number(c.amount_without_vat || 0), 'cr-num'],
    ['responsible', 'Ответственный', c => crEsc(c.responsible), c => c.responsible, 'cr-wrap'],
    ['initiator', 'Инициатор', c => crEsc(c.initiator), c => c.initiator, 'cr-wrap'],
    ['original_status', 'Наличие оригинала', c => crEsc(c.original_status), c => c.original_status, 'cr-wrap'],
].map(([key, title, cell, sort, cls]) => [key, { title, cell, sort, cls: cls || '' }]));
const CR_LAYOUT_KEY = 'korda_cr_columns';

// Column order and sorting are a per-viewer convenience, kept in this browser.
function crLayout() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(CR_LAYOUT_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const all = CR_COLUMNS.map(([key]) => key);
    const order = (Array.isArray(saved.order) ? saved.order : []).filter(key => all.includes(key));
    all.forEach(key => { if (!order.includes(key)) order.push(key); });
    const sort = saved.sort && CR_COLUMN_VIEW[saved.sort.key]?.sort ? saved.sort : null;
    return { order, sort };
}

function crSaveLayout(layout) {
    try { localStorage.setItem(CR_LAYOUT_KEY, JSON.stringify(layout)); } catch (e) { /* private mode: keep it for this page only */ }
    crState.layout = layout;
}

function crCurrentLayout() {
    if (!crState.layout) crState.layout = crLayout();
    return crState.layout;
}

// Click on a header: ascending -> descending -> unsorted.
function crSortBy(key) {
    if (!CR_COLUMN_VIEW[key]?.sort) return;
    const layout = crCurrentLayout();
    const current = layout.sort && layout.sort.key === key ? layout.sort.dir : '';
    const dir = current === '' ? 'asc' : current === 'asc' ? 'desc' : '';
    crSaveLayout({ ...layout, sort: dir ? { key, dir } : null });
    crRenderTable();
}

function crMoveColumn(fromKey, toKey) {
    if (!fromKey || fromKey === toKey) return;
    const layout = crCurrentLayout();
    const movingRight = layout.order.indexOf(fromKey) < layout.order.indexOf(toKey);
    const order = layout.order.filter(key => key !== fromKey);
    order.splice(order.indexOf(toKey) + (movingRight ? 1 : 0), 0, fromKey);
    crSaveLayout({ ...layout, order });
    crRenderHead(true);
    crRenderTable();
}

function crResetColumns() {
    crSaveLayout({ order: CR_COLUMNS.map(([key]) => key), sort: null });
    crRenderHead(true);
    crRenderTable();
}

// Column drag with plain mouse events (works the same in every browser): press a header, move, release over another one.
let crColumnDrag = null;
let crSuppressHeaderClick = false;

function crStartColumnDrag(event) {
    if (event.button !== 0) return;
    const th = event.currentTarget;
    crColumnDrag = { key: th.dataset.col, x: event.clientX, moved: false, th };
    document.addEventListener('mousemove', crMoveColumnDrag);
    document.addEventListener('mouseup', crEndColumnDrag, { once: true });
}

function crDropTarget(event) {
    const el = document.elementFromPoint(event.clientX, event.clientY);
    return el && el.closest ? el.closest('#crHeadRow th') : null;
}

function crMoveColumnDrag(event) {
    if (!crColumnDrag) return;
    if (!crColumnDrag.moved && Math.abs(event.clientX - crColumnDrag.x) < 6) return;
    crColumnDrag.moved = true;
    event.preventDefault();
    crColumnDrag.th.classList.add('cr-th--dragging');
    document.body.classList.add('cr-col-dragging');
    const target = crDropTarget(event);
    document.querySelectorAll('#crHeadRow th').forEach(th => th.classList.toggle('cr-th--drop', th === target && th !== crColumnDrag.th));
}

function crEndColumnDrag(event) {
    document.removeEventListener('mousemove', crMoveColumnDrag);
    document.body.classList.remove('cr-col-dragging');
    const drag = crColumnDrag;
    crColumnDrag = null;
    document.querySelectorAll('#crHeadRow th').forEach(th => th.classList.remove('cr-th--drop', 'cr-th--dragging'));
    if (!drag || !drag.moved) return;
    crSuppressHeaderClick = true;  // the mouseup of a drag also produces a click: it must not sort
    setTimeout(() => { crSuppressHeaderClick = false; }, 0);
    const target = crDropTarget(event);
    if (target) crMoveColumn(drag.key, target.dataset.col);
}

function crHeaderClick(key) {
    if (crSuppressHeaderClick) return;
    crSortBy(key);
}

function crSortRows(rows) {
    const sort = crCurrentLayout().sort;
    if (!sort) return rows;
    const value = CR_COLUMN_VIEW[sort.key].sort;
    const sign = sort.dir === 'desc' ? -1 : 1;
    const empty = v => v === null || v === undefined || v === '';
    return rows.slice().sort((a, b) => {
        const x = value(a), y = value(b);
        if (empty(x) || empty(y)) return empty(x) - empty(y);  // empty values always at the bottom
        const result = typeof x === 'number' && typeof y === 'number' ? x - y : crText(x).localeCompare(crText(y), 'ru', { numeric: true });
        return result * sign;
    });
}

function crRenderHead(force = false) {
    const head = document.getElementById('crHeadRow');
    if (!head) return;
    const layout = crCurrentLayout();
    head.innerHTML = layout.order.map(key => {
        const view = CR_COLUMN_VIEW[key];
        const sorted = layout.sort && layout.sort.key === key ? layout.sort.dir : '';
        return `<th class="${view.cls === 'cr-num' ? 'cr-num' : ''} cr-th ${view.sort ? 'cr-th--sortable' : ''}" data-col="${key}"
            title="${view.sort ? 'Щелчок — сортировка по возрастанию / убыванию. ' : ''}Перетащи заголовок, чтобы переставить колонку."
            onclick="crHeaderClick('${key}')">${view.title}${sorted ? `<span class="cr-sort-mark">${sorted === 'asc' ? '↑' : '↓'}</span>` : ''}</th>`;
    }).join('');
    head.querySelectorAll('th').forEach(th => th.addEventListener('mousedown', crStartColumnDrag));
    if (force) {
        const filterRow = document.getElementById('crFilterRow');
        if (filterRow) delete filterRow.dataset.ready;
    }
}

// Columns whose filter suggests the values already present in the registry.
const CR_FILTER_SUGGEST = ['status', 'doc_type_name', 'organizations', 'responsible', 'initiator', 'original_status'];

// Our organizations (is_own) vs. the other side of the contract.
function crOwnParties(contract, own) {
    return (contract.parties || []).filter(p => Boolean(Number(p.is_own)) === own);
}

function crSetColumnFilter(key, value) {
    crState.columnFilters[key] = value;
    crRenderTable();
}

function crVisibleContracts() {
    const filters = Object.entries(crState.columnFilters).filter(([, v]) => String(v || '').trim());
    if (!filters.length) return crState.contracts;
    const getters = Object.fromEntries(CR_COLUMNS);
    return crState.contracts.filter(contract => filters.every(([key, value]) => {
        // "%" как в старой программе — просто «содержит».
        const needle = String(value).replace(/%/g, '').trim().toLowerCase();
        return !needle || String(getters[key]?.(contract) ?? '').toLowerCase().includes(needle);
    }));
}

function crRenderFilterRow() {
    const row = document.getElementById('crFilterRow');
    if (!row || row.dataset.ready) return;
    row.dataset.ready = '1';
    const getters = Object.fromEntries(CR_COLUMNS);
    row.innerHTML = crCurrentLayout().order.map(key => [key, getters[key]]).map(([key, getter]) => getter
        ? `<th><input class="cr-col-filter" placeholder="фильтр" ${CR_FILTER_SUGGEST.includes(key) ? `list="crFilterList_${key}"` : ''} value="${crEsc(crState.columnFilters[key] || '')}" oninput="crSetColumnFilter('${key}', this.value)"></th>`
        : '<th></th>').join('') + CR_FILTER_SUGGEST.map(key => `<datalist id="crFilterList_${key}"></datalist>`).join('');
}

function crFillFilterSuggestions() {
    const getters = Object.fromEntries(CR_COLUMNS);
    CR_FILTER_SUGGEST.forEach(key => {
        const list = document.getElementById(`crFilterList_${key}`);
        if (!list) return;
        const values = new Set();
        crState.contracts.forEach(c => {
            if (key === 'organizations') crOwnParties(c, true).forEach(p => values.add(p.name));
            else if (getters[key]?.(c)) values.add(getters[key](c));
        });
        list.innerHTML = [...values].sort((a, b) => String(a).localeCompare(String(b), 'ru')).map(v => `<option value="${crEsc(v)}">`).join('');
    });
}

function crRenderTable() {
    crRenderHead();
    crRenderFilterRow();
    crFillFilterSuggestions();
    const body = document.getElementById('crTableBody');
    if (!body) return;
    const rows = crSortRows(crVisibleContracts());
    const order = crCurrentLayout().order;
    if (!rows.length) {
        body.innerHTML = `<tr><td colspan="${CR_COLUMNS.length}" class="cr-empty">${crState.contracts.length ? 'Ничего не найдено по фильтрам.' : 'Договоров нет. Нажми «+ Добавить договор», чтобы создать первый.'}</td></tr>`;
    } else {
        body.innerHTML = rows.map((contract, index) => `
            <tr data-id="${contract.id}" class="${crRowClass(contract)} ${contract.id === crState.selectedId ? 'cr-row--selected' : ''}" onclick="crSelectRow(${contract.id})" ondblclick="crOpenView(${contract.id})">
                ${order.map(key => `<td class="${CR_COLUMN_VIEW[key].cls}">${CR_COLUMN_VIEW[key].cell(contract, index)}</td>`).join('')}
            </tr>`).join('');
    }
    const sum = key => rows.reduce((acc, item) => acc + Number(key === 'vat_amount' && !item.vat_enabled ? 0 : item[key] || 0), 0);
    const footer = document.getElementById('crFooter');
    if (footer) {
        footer.innerHTML = `
            <span>Всего: <strong>${rows.length}</strong></span>
            <span>Отмечено: <strong>${crState.checked.size}</strong></span>
            <span class="cr-footer-sums">Сумма: <strong>${crMoney(sum('amount'))}</strong> · НДС: <strong>${crMoney(sum('vat_amount'))}</strong> · Без НДС: <strong>${crMoney(sum('amount_without_vat'))}</strong></span>`;
    }
}

function crSelectRow(id) {
    crState.selectedId = id;
    // Only move the highlight: rebuilding the rows on the first click swallowed the double click.
    document.querySelectorAll('#crTableBody tr').forEach(tr => tr.classList.toggle('cr-row--selected', tr.dataset.id === String(id)));
}

function crToggleCheck(id, checked) {
    if (checked) crState.checked.add(id);
    else crState.checked.delete(id);
    crRenderTable();
}

function crTargetIds() {
    if (crState.checked.size) return [...crState.checked];
    return crState.selectedId ? [crState.selectedId] : [];
}

function crOpenSelected() {
    if (!crState.selectedId) return customAlert('Выбери договор в таблице.');
    crOpenView(crState.selectedId);
}

function crEditSelected() {
    if (!crState.selectedId) return customAlert('Выбери договор в таблице.');
    crOpenCard(crState.selectedId);
}

function crOpenInNewTab() {
    if (!crState.selectedId) return customAlert('Выбери договор в таблице.');
    window.open(`/app#cr=${crState.selectedId}`, '_blank', 'noopener');
}

async function crCopySelected() {
    if (!crState.selectedId) return customAlert('Выбери договор, который нужно скопировать.');
    const res = await apiCall(`/cr/contracts/${crState.selectedId}/copy`, 'POST');
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось скопировать договор.'));
    showToast('Договоры', 'Копия создана');
    await renderContractRegistry();
    crOpenCard(res.id);
}

async function crDeleteSelected() {
    const ids = crTargetIds();
    if (!ids.length) return customAlert('Выбери договор или отметь несколько галочками.');
    const restoring = crState.folder === 'deleted';
    if (!restoring && !(await customConfirm(`Переместить в «Удалённые» договоров: ${ids.length}? Их можно будет восстановить.`))) return;
    let failed = 0;
    for (const id of ids) {
        const res = await apiCall(restoring ? `/cr/contracts/${id}/restore` : `/cr/contracts/${id}`, restoring ? 'POST' : 'DELETE');
        if (crFail(res)) failed += 1;
    }
    crState.checked.clear();
    crState.selectedId = 0;
    showToast('Договоры', `${restoring ? 'Восстановлено' : 'Перемещено в «Удалённые»'}${failed ? ` · без прав: ${failed}` : ''}`, failed ? 'error' : 'success');
    renderContractRegistry();
}

async function crBulkStatus() {
    const ids = crTargetIds();
    if (!ids.length) return customAlert('Выбери договор или отметь несколько галочками.');
    const status = await crChoose('Статус договора', `Новый статус для договоров: ${ids.length}`, Object.entries(CR_STATUSES));
    if (!status) return;
    let failed = 0;
    for (const id of ids) {
        const res = await apiCall(`/cr/contracts/${id}`, 'PUT', { status });
        if (crFail(res)) failed += 1;
    }
    showToast('Договоры', failed ? `Статус изменён, без прав: ${failed}` : 'Статус изменён', failed ? 'error' : 'success');
    crLoadContracts();
}

function crRegistryRows() {
    return crVisibleContracts().map((c, i) => ({
        '№': i + 1,
        'Номер': c.number,
        'Порядковый номер': c.seq_no || '',
        'Доп. номер': c.extra_number,
        'Входящий номер': c.incoming_number,
        'Номер гос. регистрации': c.gov_reg_number,
        'Статус': CR_STATUSES[c.status] || '',
        'Тип документа': c.doc_type_name || '',
        'Организация': crOwnParties(c, true).map(p => p.name).join('; '),
        'Контрагенты': crOwnParties(c, false).map(p => `${p.name}${p.inn ? ` (ИНН ${p.inn})` : ''}`).join('; '),
        'Дата создания': crDate(c.created_date),
        'Дата заключения': crDate(c.concluded_date),
        'Дата окончания': c.indefinite ? 'бессрочный' : crDate(c.end_date),
        'Сумма': Number(c.amount || 0),
        'НДС': c.vat_enabled ? 'да' : 'нет',
        '% НДС': c.vat_enabled ? Number(c.vat_rate || 0) : '',
        'Сумма НДС': c.vat_enabled ? Number(c.vat_amount || 0) : 0,
        'Сумма без НДС': Number(c.amount_without_vat || 0),
        'Ответственный': c.responsible,
        'Инициатор': c.initiator,
        'Наличие оригинала': c.original_status,
        'Предмет': c.subject,
    }));
}

function crExport(format) {
    const rows = crRegistryRows();
    const stamp = new Date().toLocaleDateString('ru-RU');
    if (format === 'print') {
        const head = rows.length ? Object.keys(rows[0]) : [];
        return crPrintWindow('Реестр договоров', `<h1>Реестр договоров на ${stamp}</h1><table><tr>${head.map(h => `<th>${crEsc(h)}</th>`).join('')}</tr>
            ${rows.map(r => `<tr>${head.map(h => `<td>${crEsc(r[h])}</td>`).join('')}</tr>`).join('')}</table>`, true);
    }
    if (typeof XLSX === 'undefined') return customAlert('Выгрузка сейчас недоступна.');
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'Договоры');
    XLSX.writeFile(book, `Реестр договоров ${stamp}.${format === 'csv' ? 'csv' : 'xlsx'}`, format === 'csv' ? { bookType: 'csv' } : undefined);
}

function crToggleExportMenu(event) {
    event.stopPropagation();
    const menu = document.getElementById('crExportMenu');
    if (!menu) return;
    menu.hidden = !menu.hidden;
    if (!menu.hidden) document.addEventListener('click', () => { menu.hidden = true; }, { once: true });
}

// ---------- approvals report ----------

async function crOpenApprovalsReport(pending = false) {
    await crLoadUsers();
    const today = crToday();
    const reportName = pending ? 'Мои согласования' : 'Отчёт по согласованиям';
    const who = crIsDirector()
        ? `<label>Согласующий<select class="cr-input" id="crRepWho">${crUserOptions(currentUser?.email, '— все согласующие —')}</select></label>`
        : '';
    const dates = pending ? '' : `
            <label>С<input class="cr-input" type="date" id="crRepFrom" value="${today}"></label>
            <label>По<input class="cr-input" type="date" id="crRepTo" value="${today}"></label>`;
    const modal = crModal(reportName, `
        <div class="cr-report-filters">${dates}
            ${who}
            ${pending && !who ? '' : '<button class="btn-primary" type="button" data-act="show">Показать</button>'}
        </div>
        <div class="cr-table-wrap" id="crRepResult"></div>`,
        `<button class="btn-secondary" type="button" data-act="xlsx">Excel</button>
         <button class="btn-secondary" type="button" data-act="print">Печать</button>
         <button class="btn-secondary" type="button" data-act="close">Закрыть</button>`, { full: true });
    let rows = [];
    const title = () => {
        const whoSelect = modal.querySelector('#crRepWho');
        const name = whoSelect ? (whoSelect.value ? whoSelect.selectedOptions[0].textContent : 'все согласующие') : (currentUser?.name || '');
        if (pending) return `Ждут согласования: ${name}, на ${crDate(today)}`;
        const from = crDate(modal.querySelector('#crRepFrom').value), to = crDate(modal.querySelector('#crRepTo').value);
        return `Согласования: ${name}, ${from === to ? from : `${from || '…'} — ${to || '…'}`}`;
    };
    const parties = r => ({ 'Организация': r.organizations.join('; '), 'Контрагенты': r.counterparties.join('; '), 'Сумма': Number(r.amount || 0) });
    const tableRows = () => rows.map((r, i) => (pending ? {
        '№': i + 1,
        'Поступил': r.created_at ? new Date(r.created_at * 1000).toLocaleDateString('ru-RU') : '',
        'Срок': crDate(r.due_date),
        'Договор': r.number,
        'Тип документа': r.doc_type_name || '',
        ...parties(r),
        'Предмет': r.subject || '',
        'Инициатор': r.initiator || '',
        'Ответственный': r.responsible || '',
        'Согласующий': r.approver,
    } : {
        '№': i + 1,
        'Дата решения': new Date(r.decided_at * 1000).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' }),
        'Договор': r.number,
        'Тип документа': r.doc_type_name || '',
        ...parties(r),
        'Согласующий': r.approver,
        'Решение': CR_APPROVAL_LABELS[r.status] || r.status,
        'Комментарий': r.comment || '',
    }));
    const load = async () => {
        const params = new URLSearchParams(pending ? { pending: 1 } : { date_from: modal.querySelector('#crRepFrom').value, date_to: modal.querySelector('#crRepTo').value });
        const whoSelect = modal.querySelector('#crRepWho');
        if (whoSelect) params.set('approver_email', whoSelect.value);
        const res = await apiCall(`/cr/approvals/report?${params}`);
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось построить отчёт.'));
        rows = res;
        const data = tableRows();
        const head = data.length ? Object.keys(data[0]) : ['Договор'];
        const late = r => pending && r.due_date && r.due_date < today;
        modal.querySelector('#crRepResult').innerHTML = `<table class="cr-table"><thead><tr>${head.map(h => `<th>${h}</th>`).join('')}</tr></thead><tbody>
            ${data.length ? data.map((r, i) => `<tr class="${late(rows[i]) ? 'cr-row--appr-overdue' : ''}" ondblclick="crOpenView(${rows[i].contract_id})">${head.map(h => `<td class="${h === 'Сумма' ? 'cr-num' : 'cr-wrap'}">${crEsc(h === 'Сумма' ? crMoney(r[h]) : r[h])}</td>`).join('')}</tr>`).join('')
                : `<tr><td colspan="${head.length}" class="cr-empty">${pending ? 'Договоров, ожидающих согласования, нет.' : 'За эти даты решений нет.'}</td></tr>`}</tbody></table>
            <p class="cr-hint">${pending ? `Ждут решения: ${data.length}. Просроченные выделены.` : `Найдено решений: ${data.length}.`} Двойной щелчок по строке — просмотр договора.</p>`;
    };
    modal.querySelector('[data-act="show"]')?.addEventListener('click', load);
    modal.querySelector('[data-act="close"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="print"]').onclick = () => {
        const data = tableRows();
        const head = data.length ? Object.keys(data[0]) : [];
        crPrintWindow(reportName, `<h1>${crEsc(title())}</h1><table><tr>${head.map(h => `<th>${crEsc(h)}</th>`).join('')}</tr>
            ${data.map(r => `<tr>${head.map(h => `<td>${crEsc(r[h])}</td>`).join('')}</tr>`).join('')}</table>`, true);
    };
    modal.querySelector('[data-act="xlsx"]').onclick = () => {
        if (typeof XLSX === 'undefined') return customAlert('Выгрузка сейчас недоступна.');
        const book = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(tableRows()), 'Согласования');
        XLSX.writeFile(book, `${title().replace(/[\\/:*?"<>|]/g, '-')}.xlsx`);
    };
    load();
}

// ---------- folders ----------

function crCurrentFolder() {
    return crState.meta.folders.find(folder => String(folder.id) === String(crState.folder));
}

async function crAddFolder() {
    const name = await crPromptName('Новая папка');
    if (!name) return;
    const res = await apiCall('/cr/folders', 'POST', { name });
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось создать папку.'));
    crLoadMeta();
}

async function crRenameFolder() {
    const folder = crCurrentFolder();
    if (!folder) return customAlert('Выбери свою папку слева (не «Все» и не «Удалённые»).');
    const name = await crPromptName('Переименовать папку', folder.name);
    if (!name) return;
    const res = await apiCall(`/cr/folders/${folder.id}`, 'PUT', { name });
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось переименовать папку.'));
    crLoadMeta();
}

async function crDeleteFolder() {
    const folder = crCurrentFolder();
    if (!folder) return customAlert('Выбери свою папку слева (не «Все» и не «Удалённые»).');
    if (!(await customConfirm(`Удалить папку «${folder.name}»? Договоры из неё останутся в «Все».`))) return;
    await apiCall(`/cr/folders/${folder.id}`, 'DELETE');
    crSelectFolder('all');
    crLoadMeta();
}

// ---------- reference data ----------

async function crLoadDocTypes() {
    const res = await apiCall('/cr/doc_types');
    crState.docTypes = crFail(res) ? [] : res;
    return crState.docTypes;
}

async function crLoadCounterparties() {
    const res = await apiCall('/cr/counterparties');
    crState.counterparties = crFail(res) ? [] : res;
    return crState.counterparties;
}

async function crLoadParams() {
    const res = await apiCall('/cr/params');
    crState.params = crFail(res) ? [] : res;
    return crState.params;
}

async function crLoadUsers() {
    if (crState.users.length) return crState.users;
    const res = await apiCall('/users/all');
    crState.users = Array.isArray(res) ? res.filter(u => u.status === 'approved') : [];
    return crState.users;
}

function crUserLabel(u) {
    const extra = [u.position, u.department].filter(Boolean).join(', ');
    return `${u.name || u.email}${extra ? ` — ${extra}` : ''}`;
}

function crUserOptions(selectedEmail, emptyLabel = '— не выбран —') {
    const selected = String(selectedEmail || '').toLowerCase();
    return [['', emptyLabel], ...crState.users
        .slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru'))
        .map(u => [String(u.email).toLowerCase(), crUserLabel(u)])]
        .map(([v, t]) => `<option value="${crEsc(v)}" ${v === selected ? 'selected' : ''}>${crEsc(t)}</option>`).join('');
}

function crIsMe(email) {
    return String(email || '').toLowerCase() === String(currentUser?.email || '').toLowerCase();
}

function crIsDirector() {
    return String(currentUser?.role || '') === 'Директор';
}

function crFormatNumber(type, seq) {
    const digits = Math.max(0, Math.min(12, Number(type.digits || 0)));
    const core = digits ? String(seq).padStart(digits, '0') : String(seq);
    return `${type.prefix || ''}${core}${type.postfix || ''}${Number(type.add_year) ? new Date().getFullYear() : ''}`;
}

function crCounterpartyOptions(selectedId, emptyLabel = '— не выбран —', ownOnly = false) {
    return `<option value="0">${emptyLabel}</option>` + crState.counterparties.filter(p => !ownOnly || Number(p.is_own)).map(p =>
        `<option value="${p.id}" ${Number(selectedId) === Number(p.id) ? 'selected' : ''}>${crEsc(p.short_name || p.name)}${p.inn ? ` · ИНН ${crEsc(p.inn)}` : ''}</option>`).join('');
}

// ---------- document types ----------

// Contract kinds are one shared list (counterparty_id = 0); older per-organization types stay only on old contracts.
const crKinds = () => crState.docTypes.filter(t => !Number(t.counterparty_id));
const crOwnOrgs = () => crState.counterparties.filter(p => Number(p.is_own));

function crKindOptions(selectedId) {
    return `<option value="0">— выбери вид договора —</option>` + crKinds().map(t =>
        `<option value="${t.id}" ${Number(selectedId) === Number(t.id) ? 'selected' : ''}>${crEsc(t.name)} (${crEsc(String(t.prefix || '').replace(/-$/, ''))})</option>`).join('');
}

function crOrgOptions(selectedId) {
    return `<option value="0">— выбери организацию —</option>` + crOwnOrgs().map(p =>
        `<option value="${p.id}" ${Number(selectedId) === Number(p.id) ? 'selected' : ''}>${crEsc(p.short_name || p.name)}</option>`).join('');
}

// Small form for a new contract kind: name + prefix. Calls onDone(newId) after saving.
function crAddKind(onDone) {
    const modal = crModal('Новый вид договора', `
        <div class="cr-form-grid cr-form-grid--2">
            <label class="cr-span-2">Наименование вида<input class="cr-input" id="crKindName" placeholder="Например: Договор аренды"></label>
            <label>Префикс номера<input class="cr-input" id="crKindPrefix" placeholder="ДА" maxlength="12"></label>
        </div>
        <p class="cr-hint">Префикс — буквы перед номером. Номер ставится сам: у каждой нашей организации свой счётчик, например ДА-41.</p>`,
        `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button><button class="btn-primary" type="button" data-act="ok">Добавить</button>`);
    modal.querySelector('#crKindName').focus();
    modal.querySelector('[data-act="cancel"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="ok"]').onclick = async () => {
        const name = modal.querySelector('#crKindName').value.trim();
        let prefix = modal.querySelector('#crKindPrefix').value.trim().toUpperCase();
        if (!name || !prefix) return customAlert('Укажи наименование и префикс.');
        if (!/[-/.]$/.test(prefix)) prefix += '-';
        const res = await apiCall('/cr/doc_types', 'POST', { name, prefix, counter: 0, digits: 0, postfix: '', add_year: 0, counterparty_id: 0 });
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось добавить вид договора.'));
        modal.closeModal();
        await crLoadDocTypes();
        showToast('Виды договоров', 'Вид добавлен');
        if (onDone) onDone(res.id);
    };
}

async function crOpenDocTypes() {
    await Promise.all([crLoadDocTypes(), crLoadCounterparties()]);
    const modal = crModal('Виды договоров и нумерация', `
        <p class="cr-hint">Вид договора выбирают из этого списка при создании договора — так все оформляют одинаково.
        Номер ставится сам: префикс вида + следующий номер <b>нашей организации</b>. У каждой организации свой счётчик, общий для всех видов
        (например, у ЕТС КОРДА: ДПП-39, затем ДТТ-40).</p>
        <div class="cr-section-title">Виды договоров</div>
        <div class="cr-toolbar-group"><button class="btn-primary" type="button" data-act="add-kind">+ Добавить вид</button></div>
        <div class="cr-table-wrap cr-table-wrap--modal">
            <table class="cr-table"><thead><tr><th>Наименование</th><th>Префикс</th><th></th></tr></thead><tbody id="crKindBody"></tbody></table>
        </div>
        <div class="cr-section-title">Счётчики наших организаций</div>
        <div class="cr-toolbar-group"><button class="btn-secondary" type="button" data-act="add-own">+ Добавить нашу организацию</button></div>
        <div class="cr-table-wrap cr-table-wrap--modal">
            <table class="cr-table"><thead><tr><th>Организация</th><th>Последний выданный номер</th><th>Следующий номер</th><th></th></tr></thead><tbody id="crOrgBody"></tbody></table>
        </div>`, '', { wide: true });
    const render = () => {
        const kinds = crKinds();
        modal.querySelector('#crKindBody').innerHTML = kinds.length ? kinds.map(t => `
            <tr><td>${crEsc(t.name)}</td><td><strong>${crEsc(t.prefix)}</strong></td>
            <td class="cr-actions"><button type="button" data-rename="${t.id}">Изменить</button><button type="button" class="cr-link-danger" data-del="${t.id}">Удалить</button></td></tr>`).join('')
            : '<tr><td colspan="3" class="cr-empty">Видов пока нет. Нажми «+ Добавить вид».</td></tr>';
        const orgs = crOwnOrgs();
        const example = kinds[0] || { prefix: '' };
        modal.querySelector('#crOrgBody').innerHTML = orgs.length ? orgs.map(p => `
            <tr><td>${crEsc(p.short_name || p.name)}</td>
            <td><input class="cr-input cr-input--narrow" type="number" min="0" data-counter="${p.id}" value="${Number(p.contract_counter || 0)}"></td>
            <td>${Number(p.contract_counter || 0) + 1} <span class="cr-muted">(например, ${crEsc(example.prefix)}${Number(p.contract_counter || 0) + 1})</span></td>
            <td class="cr-actions"><button type="button" data-save-counter="${p.id}">Сохранить</button></td></tr>`).join('')
            : '<tr><td colspan="4" class="cr-empty">Наших организаций нет. Добавь её кнопкой выше или отметь «Наша организация» в карточке контрагента.</td></tr>';
        modal.querySelectorAll('[data-del]').forEach(btn => btn.onclick = async () => {
            if (!(await customConfirm('Удалить вид договора?'))) return;
            const res = await apiCall(`/cr/doc_types/${btn.dataset.del}`, 'DELETE');
            if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось удалить вид.'));
            await crLoadDocTypes();
            render();
        });
        modal.querySelectorAll('[data-rename]').forEach(btn => btn.onclick = async () => {
            const type = crState.docTypes.find(t => t.id === Number(btn.dataset.rename));
            const name = await crPromptName('Наименование вида', type.name);
            if (name === null || !name) return;
            const prefix = await crPromptName('Префикс номера', type.prefix);
            if (prefix === null || !prefix) return;
            const res = await apiCall(`/cr/doc_types/${type.id}`, 'PUT', { ...type, name, prefix });
            if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить вид.'));
            await crLoadDocTypes();
            render();
        });
        modal.querySelectorAll('[data-save-counter]').forEach(btn => btn.onclick = async () => {
            const id = Number(btn.dataset.saveCounter);
            const counter = Number(modal.querySelector(`[data-counter="${id}"]`).value || 0);
            const res = await apiCall(`/cr/counterparties/${id}/counter`, 'PUT', { counter });
            if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить счётчик.'));
            await crLoadCounterparties();
            render();
            showToast('Нумерация', 'Счётчик сохранён');
        });
    };
    modal.querySelector('[data-act="add-kind"]').onclick = () => crAddKind(render);
    modal.querySelector('[data-act="add-own"]').onclick = () => crOpenCounterparty(0, async () => { await crLoadCounterparties(); render(); }, { is_own: 1 });
    render();
}

// ---------- create ----------

async function crOpenCreate() {
    await Promise.all([crLoadDocTypes(), crLoadCounterparties()]);
    const orgs = crOwnOrgs();
    const modal = crModal('Новый договор', `
        <div class="cr-form-grid cr-form-grid--2">
            <label class="cr-span-2">Наша организация<select class="cr-input" id="crNewOrg">${crOrgOptions(orgs.length === 1 ? orgs[0].id : 0)}</select></label>
            <label class="cr-span-2">Вид договора
                <span class="cr-input-row"><select class="cr-input" id="crNewKind">${crKindOptions(0)}</select><button class="btn-secondary" type="button" data-act="add-kind">+ Добавить</button></span>
            </label>
            <label class="cr-span-2">Номер<input class="cr-input" id="crNewNumber" readonly placeholder="Выбери организацию и вид — номер поставится сам"></label>
            <label class="cr-check cr-span-2"><input type="checkbox" id="crNewManual"> Ввести номер вручную (счётчик не изменится)</label>
        </div>
        <p class="cr-hint">После «Продолжить» откроется карточка договора. Номер = префикс вида + следующий номер нашей организации. Номер и вид можно поменять позже.</p>`,
        `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button>
         <button class="btn-primary" type="button" data-act="ok">Продолжить</button>`);
    const orgSelect = modal.querySelector('#crNewOrg');
    const kindSelect = modal.querySelector('#crNewKind');
    const numberInput = modal.querySelector('#crNewNumber');
    const manualBox = modal.querySelector('#crNewManual');
    const refresh = () => {
        const manual = manualBox.checked;
        numberInput.readOnly = !manual;
        if (manual) return numberInput.focus();
        const kind = crState.docTypes.find(t => t.id === Number(kindSelect.value));
        const org = crState.counterparties.find(p => p.id === Number(orgSelect.value));
        numberInput.value = kind && org ? crFormatNumber(kind, Number(org.contract_counter || 0) + 1) : '';
    };
    [orgSelect, kindSelect, manualBox].forEach(el => el.addEventListener('change', refresh));
    modal.querySelector('[data-act="add-kind"]').onclick = () => crAddKind(newId => { kindSelect.innerHTML = crKindOptions(newId); refresh(); });
    modal.querySelector('[data-act="cancel"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="ok"]').onclick = async () => {
        const orgId = Number(orgSelect.value);
        const kindId = Number(kindSelect.value);
        const manual = manualBox.checked;
        const number = numberInput.value.trim();
        if (!orgId) return customAlert('Выбери нашу организацию.');
        if (!kindId) return customAlert('Выбери вид договора. Если нужного нет — нажми «+ Добавить».');
        if (manual && !number) return customAlert('Введи номер договора.');
        const folderId = /^\d+$/.test(String(crState.folder)) ? Number(crState.folder) : 0;
        const res = await apiCall('/cr/contracts', 'POST', {
            doc_type_id: kindId, org_id: orgId, number, no_autonumber: manual ? 1 : 0, folder_id: folderId,
        });
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось создать договор.'));
        modal.closeModal();
        await crShowNewContract(res.id);
        crOpenCard(res.id);
        if (res.approvers) showToast('Согласования', `Лист согласования заполнен по шаблону: ${res.approvers} чел. Когда договор готов — «Отправить на согласование».`);
    };
    refresh();
}

// A just-created contract must be in the list: drop the filters that would hide it and select it.
async function crShowNewContract(id) {
    await renderContractRegistry();
    if (!crState.contracts.some(c => c.id === id)) {
        crState.columnFilters = {};
        document.querySelectorAll('#crFilterRow .cr-col-filter').forEach(el => { el.value = ''; });
        crState.statusFilter = '';
        const status = document.getElementById('crStatusFilter');
        if (status) status.value = '';
        const search = document.getElementById('crSearch');
        if (search) search.value = '';
        if (crState.mineApprovals) crToggleMine(false);
        crState.period = 'all';
        crSetPeriod('all');
        await crLoadContracts();
    }
    crState.selectedId = id;
    crRenderTable();
}

// ---------- contract card ----------

async function crOpenCard(contractId) {
    const [contract] = await Promise.all([apiCall(`/cr/contracts/${contractId}`), crLoadDocTypes(), crLoadCounterparties(), crLoadUsers(), crLoadParams()]);
    if (crFail(contract)) return customAlert(crErrorText(contract, 'Не удалось открыть договор.'));
    if (!crState.meta.folders.length) await crLoadMeta();
    crState.card = contract;
    crState.cardSection = 'main';
    crState.mainTab = 'subject';
    crState.cardDirty = false;
    const readOnly = contract.access_level !== 'edit';
    const modal = crModal(`Договор № ${contract.number}`, `
        <div class="cr-card ${readOnly ? 'cr-card--readonly' : ''}">
            <nav class="cr-card-nav" id="crCardNav"></nav>
            <div class="cr-card-body" id="crCardBody"></div>
        </div>
        <datalist id="crUsersList">${crState.users.map(u => `<option value="${crEsc(u.name || u.email)}">`).join('')}</datalist>`,
        `<span class="cr-muted" id="crCardMeta"></span>
         <button class="btn-secondary" type="button" data-act="tabs">Настройка вкладок</button>
         <button class="btn-secondary" type="button" data-act="param">Добавить польз. параметр</button>
         <button class="btn-secondary" type="button" data-act="profit">Рентабельность</button>
         <button class="btn-secondary" type="button" data-act="charts">Диаграммы</button>
         <button class="btn-secondary" type="button" data-act="print">Карточка договора</button>
         <button class="btn-secondary" type="button" data-act="view">Просмотр</button>
         <button class="btn-secondary" type="button" data-act="close">Закрыть</button>
         ${readOnly ? '' : '<button class="btn-primary" type="button" data-act="save">Сохранить</button>'}`,
        { full: true, onClose: () => {
            if (crState.cardDirty && !window.confirm('Есть несохранённые изменения. Закрыть без сохранения?')) return false;
            crState.card = null;
            renderContractRegistry();
            return true;
        } });
    crState.cardModal = modal;
    modal.querySelector('[data-act="close"]').onclick = () => modal.requestClose();
    modal.querySelector('[data-act="save"]')?.addEventListener('click', () => crSaveCard());
    modal.querySelector('[data-act="print"]').onclick = () => crPrintCard();
    modal.querySelector('[data-act="view"]').onclick = () => crViewFromCard();
    modal.querySelector('[data-act="tabs"]').onclick = () => crOpenTabSettings();
    modal.querySelector('[data-act="param"]').onclick = () => crOpenParamDialog();
    modal.querySelector('[data-act="profit"]').onclick = () => crSwitchSection('profit');
    modal.querySelector('[data-act="charts"]').onclick = () => crSwitchSection('charts');
    crRenderCard();
}

function crSectionCount(contract, key) {
    if (key === 'parties') return contract.parties.length;
    if (key === 'approvals') return contract.approvals.length;
    if (key === 'files') return contract.files.filter(f => (f.section || 'files') === 'files').length;
    if (CR_ITEM_SECTIONS[key]) return (contract.items[key] || []).length;
    return null;
}

function crRenderCard() {
    const modal = crState.cardModal;
    const contract = crState.card;
    if (!modal || !contract) return;
    modal.querySelector('.cr-modal-head h2').textContent = `Договор № ${contract.number}${contract.access_level !== 'edit' ? ' · только просмотр' : ''}`;
    const hidden = crHiddenSections();
    modal.querySelector('#crCardNav').innerHTML = '<div class="cr-card-nav-title">Разделы договора</div>' + CR_SECTIONS.filter(([key]) => key === 'main' || !hidden.has(key)).map(([key, label]) => {
        const count = crSectionCount(contract, key);
        return `<button type="button" class="${crState.cardSection === key ? 'active' : ''}" onclick="crSwitchSection('${key}')"><span class="cr-nav-label">${label}</span><span class="cr-nav-count ${count ? 'cr-nav-count--filled' : ''}">${count !== null ? count : ''}</span></button>`;
    }).join('');
    const updated = contract.updated_at ? new Date(contract.updated_at * 1000).toLocaleString('ru-RU') : '';
    modal.querySelector('#crCardMeta').textContent = `ID ${contract.id}${updated ? ` · изменён ${updated}` : ''}${contract.updated_by ? ` · ${contract.updated_by}` : ''}`;
    const body = modal.querySelector('#crCardBody');
    const section = crState.cardSection;
    if (section === 'main') { body.innerHTML = crMainSectionHtml(contract); crBindMainSection(body); }
    else if (section === 'parties') body.innerHTML = crPartiesSectionHtml(contract);
    else if (section === 'approvals') body.innerHTML = crApprovalsSectionHtml(contract);
    else if (section === 'files') body.innerHTML = crFilesSectionHtml(contract);
    else if (section === 'profit') body.innerHTML = crProfitHtml(contract);
    else if (section === 'charts') { body.innerHTML = crChartsHtml(); crDrawCharts(contract); }
    else if (CR_ITEM_SECTIONS[section]) body.innerHTML = crItemSectionHtml(contract, section) + (crRowFiles(section) ? crOrphanSpecFilesHtml(contract, section) : '');
    if (contract.access_level !== 'edit') body.querySelectorAll('input:not(.cr-keep), select, textarea, button:not(.cr-keep)').forEach(el => { el.disabled = true; });
}

function crSwitchSection(key) {
    if (crState.cardSection === 'main') crCollectMain();
    crState.cardSection = key;
    crRenderCard();
}

// ---- main

const crField = (label, name, value, type = 'text', extra = '') =>
    `<label>${label}<input class="cr-input" data-field="${name}" type="${type}" value="${crEsc(value ?? '')}" ${extra}></label>`;
const crCheck = (label, name, value) =>
    `<label class="cr-check"><input type="checkbox" data-field="${name}" ${Number(value) ? 'checked' : ''}> ${label}</label>`;
const crSelect = (label, name, value, options) =>
    `<label>${label}<select class="cr-input" data-field="${name}">${options.map(([v, text]) => `<option value="${crEsc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${crEsc(text)}</option>`).join('')}</select></label>`;

function crParamInput(param, value) {
    const attrs = `class="cr-input" data-param="${param.id}"`;
    if (param.field_type === 'list') {
        const options = String(param.options || '').split(/[\n;]/).map(s => s.trim()).filter(Boolean);
        return `<select ${attrs}><option value=""></option>${options.map(o => `<option ${o === value ? 'selected' : ''}>${crEsc(o)}</option>`).join('')}</select>`;
    }
    if (param.field_type === 'bool') return `<input type="checkbox" data-param="${param.id}" ${value === 'Да' ? 'checked' : ''}>`;
    const type = { number: 'number', date: 'date' }[param.field_type] || 'text';
    return `<input ${attrs} type="${type}" value="${crEsc(value ?? '')}">`;
}

function crMainSectionHtml(c) {
    const typeOptions = [['0', '— не выбран —'], ...crState.docTypes.filter(t => !Number(t.counterparty_id) || t.id === Number(c.doc_type_id)).map(t => [String(t.id), t.name])];
    const folderOptions = [['0', 'Все (без папки)'], ...crState.meta.folders.map(f => [String(f.id), f.name])];
    const currencyOptions = [['RUB', 'рубль'], ['USD', 'доллар США'], ['EUR', 'евро'], ['CNY', 'юань'], ['KZT', 'тенге']];
    const custom = c.custom || {};
    return `
        <div class="cr-section-title">Основные</div>
        <div class="cr-form-grid">
            ${crField('Дата создания', 'created_date', c.created_date, 'date')}
            ${crField('Дата заключения', 'concluded_date', c.concluded_date, 'date')}
            ${crField('Дата окончания', 'end_date', c.end_date, 'date')}
            ${crSelect('Статус договора', 'status', c.status || 'draft', Object.entries(CR_STATUSES))}
            ${crField('Номер договора', 'number', c.number)}
            ${crField('Порядковый номер', 'seq_no', c.seq_no || '', 'number', 'min="0"')}
            ${crField('Входящий номер договора', 'incoming_number', c.incoming_number)}
            ${crField('Дополнительный номер', 'extra_number', c.extra_number)}
            ${crField('Номер гос. регистрации', 'gov_reg_number', c.gov_reg_number)}
            ${crField('Сумма', 'amount', c.amount || '', 'number', 'step="0.01" min="0"')}
            ${crSelect('Валюта', 'currency', c.currency || 'RUB', currencyOptions)}
            ${crCheck('НДС', 'vat_enabled', c.vat_enabled)}
            ${crField('Ставка НДС, %', 'vat_rate', c.vat_rate ?? 20, 'number', 'step="0.01" min="0"')}
            ${crCheck('Ручной ввод НДС', 'vat_manual', c.vat_manual)}
            ${crField('Сумма НДС', 'vat_amount', c.vat_amount || '', 'number', 'step="0.01" min="0"')}
            <label>Сумма без НДС<input class="cr-input" id="crNoVat" readonly></label>
        </div>
        <div class="cr-form-grid">
            ${crCheck('Для служебного пользования', 'internal_only', c.internal_only)}
            ${crCheck('Отсрочка платежа', 'payment_deferral', c.payment_deferral)}
            ${crCheck('Рамочный договор', 'framework', c.framework)}
            ${crCheck('Бессрочный договор', 'indefinite', c.indefinite)}
            ${crCheck('Пролонгация', 'prolongation', c.prolongation)}
            ${crField('Условия пролонгации', 'prolongation_terms', c.prolongation_terms, 'text', 'placeholder="например: автоматически на 1 год"')}
        </div>
        <div class="cr-form-grid">
            <label>Ответственный исполнитель<select class="cr-input" data-field="responsible_email">${crUserOptions(c.responsible_email, c.responsible && !c.responsible_email ? `— ${c.responsible} (не сотрудник, выбери) —` : '— не выбран —')}</select></label>
            <label>Инициатор<select class="cr-input" data-field="initiator_email">${crUserOptions(c.initiator_email, c.initiator && !c.initiator_email ? `— ${c.initiator} (не сотрудник, выбери) —` : '— не выбран —')}</select></label>
            ${crSelect('Тип договора', 'doc_type_id', c.doc_type_id || 0, typeOptions)}
            ${crSelect('Папка', 'folder_id', c.folder_id || 0, folderOptions)}
            ${crSelect('Вид договора', 'kind', c.kind || 'other', [['other', 'Другой'], ['expense', 'Расходный'], ['income', 'Доходный']])}
            ${crField('Тендер', 'tender', c.tender)}
            ${crField('Категория', 'category', c.category)}
            ${crCheck('Уведомлять об окончании', 'notify_enabled', c.notify_enabled)}
            ${crField('…за сколько дней', 'notify_days', c.notify_days || '', 'number', 'min="0"')}
            ${crField('Дата уведомления', 'notify_date', c.notify_date, 'date')}
        </div>
        <div class="cr-main-split">
            <div>
                <div class="cr-section-title">Подписание / рассмотрение</div>
                <div class="cr-form-grid cr-form-grid--3">
                    ${crCheck('На подписании у контрагента', 'on_counterparty_signing', c.on_counterparty_signing)}
                    ${crField('Дата передачи на подпись', 'sent_for_signing_date', c.sent_for_signing_date, 'date')}
                    ${crField('Дата подписания', 'signed_date', c.signed_date, 'date')}
                    ${crCheck('Подписан', 'signed', c.signed)}
                    ${crSelect('Способ подписания', 'signing_method', c.signing_method, CR_SIGNING_METHODS.map(v => [v, v || '— не выбран —']))}
                    ${crCheck('На рассмотрении у контрагента', 'on_counterparty_review', c.on_counterparty_review)}
                    ${crField('Дата отправки контрагенту', 'sent_to_counterparty_date', c.sent_to_counterparty_date, 'date')}
                    ${crSelect('Статус оригинала', 'original_status', c.original_status, CR_ORIGINAL_STATUSES.map(v => [v, v || '— не указан —']))}
                    ${crCheck('Отметка в реестре', 'flagged', c.flagged)}
                </div>
            </div>
            <div class="cr-params">
                <div class="cr-section-title">Пользовательские параметры</div>
                ${crState.params.length ? `<table class="cr-params-table">${crState.params.map(p => `
                    <tr><td>${crEsc(p.name)}</td><td>${crParamInput(p, custom[String(p.id)])}</td>
                    <td><button type="button" class="cr-link-danger" title="Удалить параметр у всех договоров" onclick="crDeleteParam(${p.id})">✕</button></td></tr>`).join('')}</table>`
                    : '<p class="cr-muted">Параметров нет. Нажми «Добавить польз. параметр» внизу.</p>'}
            </div>
        </div>
        <div class="cr-tabs">
            ${CR_MAIN_TABS.map(([key, label]) => `<button type="button" class="cr-keep ${crState.mainTab === key ? 'active' : ''}" onclick="crSwitchMainTab('${key}')">${label}</button>`).join('')}
        </div>
        ${CR_MAIN_TABS.map(([key]) => `<textarea class="cr-input cr-tab-text" data-field="${key}" rows="6" ${crState.mainTab === key ? '' : 'hidden'}>${crEsc(c[key])}</textarea>`).join('')}`;
}

function crSwitchMainTab(key) {
    crState.mainTab = key;
    const body = crState.cardModal?.querySelector('#crCardBody');
    body?.querySelectorAll('.cr-tab-text').forEach(el => { el.hidden = el.dataset.field !== key; });
    body?.querySelectorAll('.cr-tabs button').forEach(btn => btn.classList.toggle('active', btn.getAttribute('onclick').includes(`'${key}'`)));
}

function crBindMainSection(body) {
    const get = name => body.querySelector(`[data-field="${name}"]`);
    const recalc = () => {
        const amount = Number(get('amount').value || 0);
        const vatOn = get('vat_enabled').checked;
        const manual = get('vat_manual').checked;
        const rate = Number(get('vat_rate').value || 0);
        get('vat_rate').disabled = !vatOn;
        get('vat_manual').disabled = !vatOn;
        get('vat_amount').readOnly = !(vatOn && manual);
        if (vatOn && !manual) get('vat_amount').value = rate > 0 ? (amount * rate / (100 + rate)).toFixed(2) : '0.00';
        const vat = vatOn ? Number(get('vat_amount').value || 0) : 0;
        body.querySelector('#crNoVat').value = crMoney(amount - vat);
        get('end_date').disabled = get('indefinite').checked;
        get('prolongation_terms').disabled = !get('prolongation').checked;
    };
    body.querySelectorAll('[data-field], [data-param]').forEach(el => {
        el.addEventListener('input', () => { crState.cardDirty = true; recalc(); });
        el.addEventListener('change', () => { crState.cardDirty = true; recalc(); });
    });
    recalc();
}

function crCollectMain() {
    const body = crState.cardModal?.querySelector('#crCardBody');
    if (!body || !crState.card || crState.cardSection !== 'main') return;
    body.querySelectorAll('[data-field]').forEach(el => {
        crState.card[el.dataset.field] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value;
    });
    const custom = { ...(crState.card.custom || {}) };
    body.querySelectorAll('[data-param]').forEach(el => {
        custom[el.dataset.param] = el.type === 'checkbox' ? (el.checked ? 'Да' : '') : el.value;
    });
    crState.card.custom = custom;
}

async function crSaveCard() {
    if (crState.cardSection === 'main') crCollectMain();
    const c = crState.card;
    if (!String(c.number || '').trim()) return customAlert('Номер договора не может быть пустым.');
    const fields = ['number', 'seq_no', 'extra_number', 'incoming_number', 'gov_reg_number', 'flagged', 'created_date', 'concluded_date', 'end_date',
        'amount', 'currency', 'vat_enabled', 'vat_rate', 'vat_manual', 'vat_amount', 'kind', 'responsible_email', 'initiator_email', 'tender', 'category',
        'notify_enabled', 'notify_days', 'notify_date', 'internal_only', 'payment_deferral', 'framework',
        'prolongation', 'prolongation_terms', 'indefinite', 'on_counterparty_signing', 'sent_for_signing_date', 'signed_date', 'signed',
        'signing_method', 'on_counterparty_review', 'sent_to_counterparty_date', 'original_status', 'doc_type_id', 'folder_id', 'status',
        ...CR_MAIN_TABS.map(([key]) => key), 'custom'];
    const payload = Object.fromEntries(fields.map(key => [key, c[key]]));
    const res = await apiCall(`/cr/contracts/${c.id}`, 'PUT', payload);
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить договор.'));
    crState.card = { ...c, ...res.contract };
    crState.cardDirty = false;
    crRenderCard();
    showToast('Договоры', 'Договор сохранён');
}

async function crReloadCard() {
    const fresh = await apiCall(`/cr/contracts/${crState.card.id}`);
    if (crFail(fresh)) return;
    if (crState.cardSection === 'main') crCollectMain();
    const keep = crState.cardDirty ? crState.card : {};
    crState.card = { ...fresh, ...keep, parties: fresh.parties, approvals: fresh.approvals, files: fresh.files, items: fresh.items, flags: fresh.flags, access_level: fresh.access_level };
    crRenderCard();
}

// ---- tab settings & custom params

function crOpenTabSettings() {
    const hidden = crHiddenSections();
    const modal = crModal('Настройка вкладок', `
        <p class="cr-hint">Сними галочки у разделов, которыми не пользуешься, — они пропадут из меню карточки. Настройка сохраняется в этом браузере.</p>
        <div class="cr-form-grid cr-form-grid--2">
            ${CR_SECTIONS.filter(([key]) => key !== 'main').map(([key, label]) => `<label class="cr-check"><input type="checkbox" data-sec="${key}" ${hidden.has(key) ? '' : 'checked'}> ${label}</label>`).join('')}
        </div>`,
        `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button><button class="btn-primary" type="button" data-act="ok">Применить</button>`);
    modal.querySelector('[data-act="cancel"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="ok"]').onclick = () => {
        const next = [...modal.querySelectorAll('[data-sec]')].filter(el => !el.checked).map(el => el.dataset.sec);
        try { localStorage.setItem(CR_HIDDEN_KEY, JSON.stringify(next)); } catch (e) { /* private mode: setting just won't persist */ }
        modal.closeModal();
        if (next.includes(crState.cardSection)) crState.cardSection = 'main';
        crRenderCard();
    };
}

function crOpenParamDialog() {
    const modal = crModal('Новый пользовательский параметр', `
        <div class="cr-form-grid cr-form-grid--2">
            <label class="cr-span-2">Название<input class="cr-input" id="crParamName" placeholder="Например: Срок исполнения обязательств"></label>
            <label>Тип<select class="cr-input" id="crParamType">
                <option value="text">Текст</option><option value="number">Число</option><option value="date">Дата</option>
                <option value="list">Список значений</option><option value="bool">Да / нет</option></select></label>
            <label>Значения списка<input class="cr-input" id="crParamOptions" placeholder="через ; — только для типа «Список»"></label>
        </div>
        <p class="cr-hint">Параметр появится во всех договорах в блоке «Пользовательские параметры».</p>`,
        `<button class="btn-secondary" type="button" data-act="cancel">Отмена</button><button class="btn-primary" type="button" data-act="ok">Добавить</button>`);
    modal.querySelector('[data-act="cancel"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="ok"]').onclick = async () => {
        const res = await apiCall('/cr/params', 'POST', {
            name: modal.querySelector('#crParamName').value.trim(),
            field_type: modal.querySelector('#crParamType').value,
            options: modal.querySelector('#crParamOptions').value,
        });
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось добавить параметр.'));
        modal.closeModal();
        if (crState.cardSection === 'main') crCollectMain();
        await crLoadParams();
        crState.cardSection = 'main';
        crRenderCard();
    };
}

async function crDeleteParam(paramId) {
    if (!(await customConfirm('Удалить параметр из всех договоров? Введённые значения перестанут показываться.'))) return;
    crCollectMain();
    await apiCall(`/cr/params/${paramId}`, 'DELETE');
    await crLoadParams();
    crRenderCard();
}

// ---- generic sections (payments, stages, claims...)

function crItemInput(col, value) {
    const [key, label, type, options] = col;
    const attrs = `class="cr-input" data-item="${key}"`;
    if (type === 'select') {
        const opts = options.map(o => Array.isArray(o) ? o : [o, o]);
        return `<label>${label}<select ${attrs}>${opts.map(([v, t]) => `<option value="${crEsc(v)}" ${String(v) === String(value ?? '') ? 'selected' : ''}>${crEsc(t)}</option>`).join('')}</select></label>`;
    }
    if (type === 'useremail') {
        return `<label>${label}<select ${attrs}><option value="">— выбери —</option>${crState.users.map(u => `<option value="${crEsc(String(u.email).toLowerCase())}" ${String(u.email).toLowerCase() === String(value || '') ? 'selected' : ''}>${crEsc(u.name || u.email)} (${crEsc(u.email)})</option>`).join('')}</select></label>`;
    }
    const inputType = { date: 'date', money: 'number' }[type] || 'text';
    return `<label>${label}<input ${attrs} type="${inputType}" ${type === 'money' ? 'step="0.01"' : ''} ${type === 'user' ? 'list="crUsersList"' : ''} value="${crEsc(value ?? '')}"></label>`;
}

function crItemCell(col, value) {
    const [, , type, options] = col;
    if (type === 'date') return crDate(value);
    if (type === 'money') return value === '' || value === undefined ? '' : crMoney(value);
    if (type === 'select' && Array.isArray(options?.[0])) return crEsc((options.find(([v]) => v === value) || [value, value])[1]);
    if (type === 'useremail') {
        const user = crState.users.find(u => String(u.email).toLowerCase() === String(value || '').toLowerCase());
        return crEsc(user ? `${user.name || user.email}` : value);
    }
    return crEsc(value);
}

function crItemSectionHtml(contract, section) {
    const schema = CR_ITEM_SECTIONS[section];
    const rows = contract.items[section] || [];
    const editing = crState.editingItem && crState.editingItem.section === section ? crState.editingItem : null;
    const values = editing ? rows.find(r => r.id === editing.id) || {} : {};
    const totals = (schema.totals || []).map(key => {
        const col = schema.cols.find(c => c[0] === key);
        return `${col[1]}: <strong>${crMoney(rows.reduce((acc, r) => acc + Number(r[key] || 0), 0))}</strong>`;
    }).join(' · ');
    const accessHint = section === 'access'
        ? '<p class="cr-hint">Если список пуст — договор видят все сотрудники с доступом к документам. Если добавить хотя бы одного человека — договор видят только директор, автор договора и люди из списка.</p>' : '';
    return `
        <div class="cr-section-title">${schema.title}</div>
        ${accessHint}
        <div class="cr-item-box">
        <div class="cr-item-box-title">${editing ? 'Изменение строки' : 'Новая строка'}</div>
        ${crRowFiles(section) ? `<ol class="cr-steps"><li>Заполни поля (вид, номер, дату…)</li><li>Выбери файл — можно сразу несколько</li><li>Нажми «${editing ? 'Сохранить строку' : 'Добавить строку'}» — строка с файлом появится в таблице ниже</li></ol>` : ''}
        <div class="cr-form-grid cr-item-form">${schema.cols.map(col => crItemInput(col, values[col[0]])).join('')}${crRowFiles(section) ? `<label class="cr-span-2">Файл (Word, Excel, PDF, фото)${editing ? ' (добавится к уже прикреплённым)' : ''}<input class="cr-input" type="file" id="crItemFile" multiple></label>` : ''}</div>
        <div class="cr-toolbar-group">
            <button class="btn-primary" type="button" onclick="crSaveItem('${section}')">${editing ? 'Сохранить строку' : 'Добавить строку'}</button>
            ${editing ? `<button class="btn-secondary" type="button" onclick="crCancelItemEdit()">Отмена</button>` : ''}
            <button class="btn-secondary cr-keep" type="button" onclick="crExportItems('${section}')">Excel</button>
        </div>
        </div>
        <div class="cr-table-wrap">
            <table class="cr-table"><thead><tr><th>№</th>${schema.cols.map(c => `<th>${c[1]}</th>`).join('')}${crRowFiles(section) ? '<th>Файл</th>' : ''}<th>Добавил</th><th></th></tr></thead>
            <tbody>${rows.length ? rows.map((r, i) => `
                <tr class="${editing && editing.id === r.id ? 'cr-row--selected' : ''}" ondblclick="crEditItem('${section}', ${r.id})">
                    <td>${i + 1}</td>${schema.cols.map(c => `<td class="${c[2] === 'money' ? 'cr-num' : ''}">${crItemCell(c, r[c[0]])}</td>`).join('')}
                    ${crRowFiles(section) ? `<td class="cr-wrap">${crItemFilesHtml(contract, r.id)}</td>` : ''}
                    <td class="cr-muted">${crEsc(r.created_by)}</td>
                    <td class="cr-actions"><button type="button" onclick="crEditItem('${section}', ${r.id})">Изменить</button><button type="button" class="cr-link-danger" onclick="crDeleteItem(${r.id})">Удалить</button></td>
                </tr>`).join('') : `<tr><td colspan="${schema.cols.length + (crRowFiles(section) ? 4 : 3)}" class="cr-empty">Записей нет.</td></tr>`}</tbody></table>
        </div>
        ${totals ? `<div class="cr-footer">${totals}</div>` : ''}`;
}

function crEditItem(section, id) {
    crState.editingItem = { section, id };
    crRenderCard();
}

function crCancelItemEdit() {
    crState.editingItem = null;
    crRenderCard();
}

async function crSaveItem(section) {
    const body = crState.cardModal.querySelector('#crCardBody');
    const data = {};
    body.querySelectorAll('[data-item]').forEach(el => {
        const col = CR_ITEM_SECTIONS[section].cols.find(c => c[0] === el.dataset.item);
        data[el.dataset.item] = col && col[2] === 'money' && el.value !== '' ? Number(el.value) : el.value.trim();
    });
    const hasFile = !!body.querySelector('#crItemFile')?.files?.length;
    if (!hasFile && !Object.values(data).some(v => v !== '' && v !== undefined)) return customAlert('Заполни хотя бы одно поле.');
    const editing = crState.editingItem && crState.editingItem.section === section ? crState.editingItem : null;
    const res = editing
        ? await apiCall(`/cr/items/${editing.id}`, 'PUT', { data })
        : await apiCall(`/cr/contracts/${crState.card.id}/items`, 'POST', { section, data });
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить запись.'));
    const fileInput = body.querySelector('#crItemFile');
    const itemId = editing ? editing.id : res.id;
    for (const file of [...(fileInput?.files || [])]) {
        const form = new FormData();
        form.append('file', file);
        form.append('title', section === 'specs'
            ? [data.kind, data.number ? `№ ${data.number}` : '', data.date ? `от ${crDate(data.date)}` : ''].filter(Boolean).join(' ')
            : `${CR_ITEM_SECTIONS[section].title}: ${Object.values(data).find(v => typeof v === 'string' && v) || ''}`.trim());
        form.append('section', section);
        form.append('item_id', String(itemId));
        const up = await apiCall(`/cr/contracts/${crState.card.id}/files`, 'POST', form);
        if (crFail(up)) customAlert(`${file.name}: ${crErrorText(up, 'не загрузился')}`);
    }
    crState.editingItem = null;
    crReloadCard();
}

function crItemFilesHtml(contract, itemId) {
    return contract.files.filter(f => Number(f.item_id) === Number(itemId)).map(f =>
        `<div><a href="${crEsc(f.file_url)}" target="_blank" rel="noopener">${crEsc(f.filename)}</a> <button type="button" class="cr-link-danger" onclick="crDeleteFile(${f.id})">убрать</button></div>`).join('') || '<span class="cr-muted">—</span>';
}

// Every row section except «Права доступа» can carry files.
function crRowFiles(section) {
    return section !== 'access' && !!CR_ITEM_SECTIONS[section];
}

// Files left without a row (uploaded before rows had files, or their row was deleted): still visible, can be removed.
function crOrphanSpecFilesHtml(contract, section) {
    const files = contract.files.filter(f => f.section === section && !Number(f.item_id));
    if (!files.length) return '';
    return `<div class="cr-section-title">Файлы без строки</div>
        <p class="cr-muted">Загружены отдельно от строк. Новые файлы прикрепляй в форме строки — поле «Файл».</p>
        <div class="cr-table-wrap"><table class="cr-table"><thead><tr><th>Название</th><th>Файл</th><th>Дата</th><th></th></tr></thead><tbody>${files.map(f => `
            <tr><td class="cr-wrap"><a href="${crEsc(f.file_url)}" target="_blank" rel="noopener">${crEsc(f.title || f.filename)}</a></td><td class="cr-wrap">${crEsc(f.filename)}</td>
            <td>${new Date(f.created_at * 1000).toLocaleString('ru-RU')}</td><td><button class="cr-link-danger" type="button" onclick="crDeleteFile(${f.id})">Удалить</button></td></tr>`).join('')}</tbody></table></div>`;
}

async function crDeleteItem(itemId) {
    if (!(await customConfirm('Удалить запись? Прикреплённые файлы останутся в разделе ниже.'))) return;
    const res = await apiCall(`/cr/items/${itemId}`, 'DELETE');
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось удалить запись.'));
    crState.editingItem = null;
    crReloadCard();
}

function crExportItems(section) {
    if (typeof XLSX === 'undefined') return customAlert('Выгрузка сейчас недоступна.');
    const schema = CR_ITEM_SECTIONS[section];
    const rows = (crState.card.items[section] || []).map(r => Object.fromEntries(schema.cols.map(c => [c[1], c[2] === 'money' ? Number(r[c[0]] || 0) : (c[2] === 'date' ? crDate(r[c[0]]) : r[c[0]] ?? '')])));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), schema.title.slice(0, 30).replace(/[\\/?*[\]:]/g, ' '));
    XLSX.writeFile(book, `${schema.title.replace(/[\\/:*?"<>|]/g, ' ')} ${crState.card.number.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`);
}

// ---- profitability & charts

function crSum(rows, key, filter = () => true) {
    return (rows || []).filter(filter).reduce((acc, r) => acc + Number(r[key] || 0), 0);
}

function crProfitData(c) {
    const items = c.items || {};
    const base = Number(c.amount || 0) - (Number(c.vat_enabled) ? Number(c.vat_amount || 0) : 0);
    const supplements = crSum(items.supplements, 'amount_change');
    const contractValue = base + supplements;
    const costs = crSum(items.costs, 'amount');
    const subcontracts = crSum(items.subcontracts, 'amount');
    const payIn = crSum(items.payments, 'fact_amount', r => r.direction !== 'Исходящий');
    const payOut = crSum(items.payments, 'fact_amount', r => r.direction === 'Исходящий');
    const planIn = crSum(items.payments, 'plan_amount', r => r.direction !== 'Исходящий');
    const penalties = crSum(items.payments, 'fact_amount', r => ['Неустойка', 'Штраф', 'Пени'].includes(r.kind));
    const expenses = costs + subcontracts;
    const profit = c.kind === 'expense' ? -(contractValue + expenses) : contractValue - expenses;
    return { base, supplements, contractValue, costs, subcontracts, expenses, payIn, payOut, planIn, penalties, profit,
        margin: contractValue ? (profit / contractValue) * 100 : 0 };
}

function crProfitHtml(c) {
    const d = crProfitData(c);
    const row = (label, value, strong = false) => `<tr><td>${label}</td><td class="cr-num">${strong ? '<strong>' : ''}${crMoney(value)}${strong ? '</strong>' : ''}</td></tr>`;
    return `
        <div class="cr-section-title">Рентабельность договора</div>
        <div class="cr-kpis">
            <div><span>Стоимость договора без НДС</span><strong>${crMoney(d.contractValue)}</strong></div>
            <div><span>Расходы (затраты + субподряды)</span><strong>${crMoney(d.expenses)}</strong></div>
            <div><span>${c.kind === 'expense' ? 'Итого расходов по договору' : 'Прибыль'}</span><strong class="${d.profit < 0 ? 'cr-neg' : 'cr-pos'}">${crMoney(d.profit)}</strong></div>
            <div><span>Рентабельность</span><strong>${c.kind === 'expense' ? '—' : `${d.margin.toFixed(1)} %`}</strong></div>
        </div>
        <table class="cr-table cr-table--compact">
            ${row('Сумма договора без НДС', d.base)}
            ${row('Изменения по доп. соглашениям', d.supplements)}
            ${row('Затраты', d.costs)}
            ${row('Субподряды', d.subcontracts)}
            ${row('Поступило оплат (факт)', d.payIn)}
            ${row('Ожидается поступлений (план)', d.planIn)}
            ${row('Оплачено нами (факт)', d.payOut)}
            ${row('Неустойки, штрафы, пени', d.penalties)}
            ${row(c.kind === 'expense' ? 'Итого расходов' : 'Прибыль', d.profit, true)}
        </table>
        <p class="cr-hint">Считается по разделам «Платежи и неустойка», «Затраты», «Субподряды» и «Доп. соглашения». Вид договора «Расходный» показывает итог расходов вместо прибыли.</p>`;
}

function crChartsHtml() {
    return `
        <div class="cr-section-title">Диаграммы</div>
        <div class="cr-charts">
            <div><h4>Платежи по месяцам: план и факт</h4><div class="cr-chart-box"><canvas id="crChartPayments"></canvas></div></div>
            <div><h4>Структура расходов</h4><div class="cr-chart-box"><canvas id="crChartCosts"></canvas></div></div>
        </div>
        <p class="cr-hint" id="crChartsHint"></p>`;
}

function crDrawCharts(c) {
    const hint = document.getElementById('crChartsHint');
    if (typeof Chart === 'undefined') { if (hint) hint.textContent = 'Библиотека диаграмм не загрузилась.'; return; }
    const payments = c.items.payments || [];
    const months = new Map();
    const bump = (date, key, value) => {
        if (!date) return;
        const month = String(date).slice(0, 7);
        if (!months.has(month)) months.set(month, { plan: 0, fact: 0 });
        months.get(month)[key] += Number(value || 0);
    };
    payments.forEach(p => { bump(p.plan_date, 'plan', p.plan_amount); bump(p.fact_date, 'fact', p.fact_amount); });
    const labels = [...months.keys()].sort();
    (crState.charts || []).forEach(chart => chart.destroy());
    crState.charts = [];
    crState.charts.push(new Chart(document.getElementById('crChartPayments'), {
        type: 'bar',
        data: { labels: labels.map(m => m.split('-').reverse().join('.')), datasets: [
            { label: 'План', data: labels.map(m => months.get(m).plan), backgroundColor: '#9cc9c3' },
            { label: 'Факт', data: labels.map(m => months.get(m).fact), backgroundColor: '#0f766e' }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { datalabels: { display: false } } },
    }));
    const byArticle = {};
    (c.items.costs || []).forEach(r => { byArticle[r.article || 'Без статьи'] = (byArticle[r.article || 'Без статьи'] || 0) + Number(r.amount || 0); });
    const subTotal = crSum(c.items.subcontracts, 'amount');
    if (subTotal) byArticle['Субподряды'] = subTotal;
    const palette = ['#0f766e', '#d97706', '#2563eb', '#c2413b', '#7c3aed', '#059669', '#64748b'];
    crState.charts.push(new Chart(document.getElementById('crChartCosts'), {
        type: 'doughnut',
        data: { labels: Object.keys(byArticle), datasets: [{ data: Object.values(byArticle), backgroundColor: Object.keys(byArticle).map((_, i) => palette[i % palette.length]) }] },
        options: { responsive: true, maintainAspectRatio: false, plugins: { datalabels: { display: false } } },
    }));
    if (hint) hint.textContent = !labels.length && !Object.keys(byArticle).length ? 'Данных пока нет: заполни разделы «Платежи и неустойка» и «Затраты».' : '';
}

// ---- parties

function crPartiesSectionHtml(c) {
    return `
        <div class="cr-section-title">Контрагенты (стороны договора)</div>
        <div class="cr-form-grid cr-form-grid--party">
            <label class="cr-span-2">Контрагент<select class="cr-input" id="crPartyCounterparty">${crCounterpartyOptions(0, '— выбери контрагента —')}</select></label>
            <label>Роль<select class="cr-input" id="crPartyRole">${CR_ROLES.map(r => `<option>${r}</option>`).join('')}</select></label>
            <label class="cr-check"><input type="checkbox" id="crPartyMailing"> Участвует в авторассылке</label>
        </div>
        <div class="cr-toolbar-group">
            <button class="btn-primary" type="button" onclick="crAddParty()">Добавить сторону</button>
            <button class="btn-secondary" type="button" onclick="crOpenCounterparty(0, crAfterCounterpartyCreated)">+ Новый контрагент</button>
            <button class="btn-secondary cr-keep" type="button" onclick="crExportParties()">Excel</button>
            <button class="btn-secondary cr-keep" type="button" onclick="crPrintEnvelope()">Печать конверта</button>
        </div>
        <div class="cr-table-wrap">
            <table class="cr-table"><thead><tr><th></th><th>Контрагент (сторона договора)</th><th>Роль</th><th>ИНН</th><th>КПП</th><th>Авторассылка</th><th></th></tr></thead>
            <tbody>${c.parties.length ? c.parties.map(p => `
                <tr ondblclick="crOpenCounterparty(${p.counterparty_id})">
                    <td><input type="radio" name="crEnvelopeParty" value="${p.id}" class="cr-keep" title="Для печати конверта"></td>
                    <td class="cr-wrap">${crEsc(p.name)}</td>
                    <td><select class="cr-input cr-input--sm" onchange="crUpdateParty(${p.id}, this.value, this.closest('tr').querySelector('input[type=checkbox]').checked ? 1 : 0)">${CR_ROLES.map(r => `<option ${r === p.role ? 'selected' : ''}>${r}</option>`).join('')}${CR_ROLES.includes(p.role) || !p.role ? '' : `<option selected>${crEsc(p.role)}</option>`}</select></td>
                    <td>${crEsc(p.inn)}</td><td>${crEsc(p.kpp)}</td>
                    <td><input type="checkbox" ${Number(p.auto_mailing) ? 'checked' : ''} onchange="crUpdateParty(${p.id}, this.closest('tr').querySelector('select').value, this.checked ? 1 : 0)"></td>
                    <td><button class="cr-link-danger" type="button" onclick="crDeleteParty(${p.id})">Удалить</button></td>
                </tr>`).join('') : '<tr><td colspan="7" class="cr-empty">Стороны не указаны.</td></tr>'}</tbody></table>
        </div>
        <p class="cr-hint">Двойной щелчок по строке откроет карточку контрагента. Для печати конверта отметь получателя кружком слева.</p>`;
}

// A counterparty created from the card goes straight into the contract with the chosen role.
async function crAfterCounterpartyCreated(id) {
    await crLoadCounterparties();
    const select = document.getElementById('crPartyCounterparty');
    if (!select || !id) return crRenderCard();
    if (crState.card.parties.some(p => Number(p.counterparty_id) === Number(id))) return crRenderCard();
    select.innerHTML = crCounterpartyOptions(id);
    await crAddParty();
}

async function crAddParty() {
    const counterpartyId = Number(document.getElementById('crPartyCounterparty')?.value || 0);
    if (!counterpartyId) return customAlert('Выбери контрагента или создай нового.');
    const res = await apiCall(`/cr/contracts/${crState.card.id}/parties`, 'POST', {
        counterparty_id: counterpartyId,
        role: document.getElementById('crPartyRole').value,
        auto_mailing: document.getElementById('crPartyMailing').checked ? 1 : 0,
    });
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось добавить сторону.'));
    crReloadCard();
}

async function crUpdateParty(partyId, role, autoMailing) {
    const res = await apiCall(`/cr/parties/${partyId}`, 'PUT', { role, auto_mailing: autoMailing });
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось изменить сторону.'));
    crReloadCard();
}

async function crDeleteParty(partyId) {
    if (!(await customConfirm('Убрать контрагента из договора?'))) return;
    await apiCall(`/cr/parties/${partyId}`, 'DELETE');
    crReloadCard();
}

function crExportParties() {
    if (typeof XLSX === 'undefined') return customAlert('Выгрузка сейчас недоступна.');
    const rows = crState.card.parties.map(p => ({ 'Контрагент': p.name, 'Роль': p.role, 'ИНН': p.inn, 'КПП': p.kpp, 'Адрес': p.legal_address, 'Авторассылка': Number(p.auto_mailing) ? 'да' : 'нет' }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'Стороны');
    XLSX.writeFile(book, `Стороны договора ${crState.card.number.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`);
}

function crPrintEnvelope() {
    const c = crState.card;
    const pickedId = Number(document.querySelector('input[name="crEnvelopeParty"]:checked')?.value || 0);
    const recipient = c.parties.find(p => p.id === pickedId) || c.parties.find(p => p.role !== 'Наша организация');
    if (!recipient) return customAlert('Добавь контрагента в договор или отметь получателя кружком.');
    const sender = c.parties.find(p => p.role === 'Наша организация' && p.id !== recipient.id);
    if (!recipient.legal_address) customAlert('У получателя не заполнен адрес — конверт напечатается без него. Адрес можно указать в карточке контрагента.');
    crPrintWindow(`Конверт ${recipient.name}`, `
        <style>@page{size:220mm 110mm;margin:0}body{margin:0}.env{width:220mm;height:110mm;position:relative;font:14px Arial,sans-serif}
        .from{position:absolute;left:12mm;top:10mm;width:90mm;font-size:12px}.to{position:absolute;right:14mm;bottom:16mm;width:105mm;font-size:15px;line-height:1.5}
        .lbl{font-size:10px;color:#555;text-transform:uppercase}</style>
        <div class="env">
            <div class="from"><div class="lbl">От кого</div>${crEsc(sender?.name || '')}<br>${crEsc(sender?.legal_address || '')}</div>
            <div class="to"><div class="lbl">Кому</div><strong>${crEsc(recipient.name)}</strong><br>${crEsc(recipient.legal_address || '')}</div>
        </div>`, false, true);
}

// ---- approvals

function crApprovalsSectionHtml(c) {
    const today = crToday();
    const time = ts => ts ? new Date(ts * 1000).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    return `
        <div class="cr-section-title">Согласования</div>
        ${c.status === 'draft' && c.approvals.some(a => a.status === 'pending') && c.access_level === 'edit' ? `
        <div class="cr-callout">Лист согласования заполнен, но согласующим ещё ничего не отправлено. Когда договор готов, нажми кнопку — каждый получит письмо и уведомление.
            <button class="btn-primary" type="button" onclick="crSendForApproval()">Отправить на согласование</button></div>` : ''}
        <div class="cr-form-grid cr-form-grid--party">
            <label class="cr-span-2">Отметить весь отдел<select class="cr-input" id="crApproverDept" onchange="crTickDepartment(this.value)"><option value="">— выбери отдел —</option>${crDepartments().map(d => `<option value="${crEsc(d)}">${crEsc(d)}</option>`).join('')}</select></label>
            <label>Согласовать до<input class="cr-input" id="crApproverDue" type="date"></label>
            <span class="cr-muted">Отметь галочками нужных сотрудников и нажми «Добавить отмеченных». Постоянные группы сохраняются в «Шаблонах листа согласования».</span>
        </div>
        <div class="cr-approver-pick" id="crApproverPick">${crState.users.slice().sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ru')).map(u =>
            `<label class="cr-check"><input type="checkbox" value="${crEsc(String(u.email).toLowerCase())}" data-dept="${crEsc(String(u.department || '').trim())}"> ${crEsc(crUserLabel(u))}</label>`).join('') || '<span class="cr-muted">Сотрудников пока нет.</span>'}</div>
        <div class="cr-toolbar-group">
            <button class="btn-primary" type="button" onclick="crAddApproval()">Добавить отмеченных</button>
            <button class="btn-secondary" type="button" onclick="crOpenApprovalTemplates()">Шаблоны листа согласования</button>
            <button class="btn-secondary cr-keep" type="button" onclick="crPrintApprovals()">Печать листа согласования</button>
            <button class="btn-secondary cr-keep" type="button" onclick="crExportApprovals()">Excel</button>
        </div>
        <div class="cr-table-wrap">
            <table class="cr-table"><thead><tr><th>№</th><th>Дата согласования</th><th>Время факт.</th><th>Согласующий</th><th>Отдел</th><th>Должность</th><th>Срок</th><th>Состояние</th><th>Комментарий</th><th></th></tr></thead>
            <tbody>${c.approvals.length ? c.approvals.map((a, i) => `
                <tr class="${a.status === 'pending' && a.due_date && a.due_date < today ? 'cr-row--appr-overdue' : ''}">
                    <td>${i + 1}</td>
                    <td>${a.decided_at ? new Date(a.decided_at * 1000).toLocaleDateString('ru-RU') : ''}</td>
                    <td>${time(a.decided_at)}</td>
                    <td>${crEsc(a.approver)}${crIsMe(a.approver_email) ? ' <span class="cr-badge">вы</span>' : ''}${!a.approver_email ? ' <span class="cr-muted" title="Добавлен до привязки к сотрудникам">(не сотрудник)</span>' : ''}</td><td>${crEsc(a.department)}</td><td>${crEsc(a.position)}</td>
                    <td>${crDate(a.due_date)}</td>
                    <td><span class="cr-status cr-status--${a.status}">${CR_APPROVAL_LABELS[a.status] || a.status}</span></td>
                    <td class="cr-wrap">${crEsc(a.comment)}</td>
                    <td class="cr-actions">
                        ${crIsMe(a.approver_email) || crIsDirector() ? (a.status === 'pending' ? `
                            <button type="button" class="cr-keep" onclick="crDecide(${a.id}, 'approved')">Согласовать</button>
                            <button type="button" class="cr-keep" onclick="crDecide(${a.id}, 'approved_with_notes')">С замечаниями</button>
                            <button type="button" class="cr-keep" onclick="crDecide(${a.id}, 'rejected')">Отклонить</button>` : `
                            <button type="button" class="cr-keep" onclick="crDecide(${a.id}, 'pending')">Вернуть в процесс</button>`) : `<span class="cr-muted">${a.status === 'pending' ? 'ждёт решения' : ''}</span>`}
                        ${crState.card.access_level === 'edit' ? `<button type="button" class="cr-link-danger" onclick="crDeleteApproval(${a.id})">Удалить</button>` : ''}
                    </td>
                </tr>`).join('') : '<tr><td colspan="10" class="cr-empty">Лист согласования пуст. Добавь согласующих или примени шаблон.</td></tr>'}</tbody></table>
        </div>`;
}

async function crSendForApproval() {
    const res = await apiCall(`/cr/contracts/${crState.card.id}/send_for_approval`, 'POST');
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось отправить на согласование.'));
    showToast('Согласования', `Отправлено согласующим: ${res.count}`);
    crReloadCard();
}

function crTickDepartment(department) {
    if (!department) return;
    document.querySelectorAll('#crApproverPick input').forEach(el => { if (el.dataset.dept === department) el.checked = true; });
}

function crDepartments() {
    return [...new Set(crState.users.map(u => String(u.department || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'));
}

async function crAddApproval() {
    const emails = [...document.querySelectorAll('#crApproverPick input:checked')].map(el => el.value);
    if (!emails.length) return customAlert('Отметь галочками сотрудников, которых нужно добавить.');
    const waiting = new Set(crState.card.approvals.filter(a => a.status === 'pending').map(a => String(a.approver_email || '').toLowerCase()));
    const toAdd = emails.filter(email => !waiting.has(email));
    if (!toAdd.length) return customAlert('Отмеченные сотрудники уже в листе согласования и ещё не приняли решение.');
    const due = document.getElementById('crApproverDue').value;
    for (const email of toAdd) {
        const res = await apiCall(`/cr/contracts/${crState.card.id}/approvals`, 'POST', { approver_email: email, due_date: due });
        if (crFail(res)) { customAlert(crErrorText(res, 'Не удалось добавить согласующего.')); break; }
    }
    crReloadCard();
}

async function crDecide(approvalId, status) {
    const comment = await crAskDecisionComment(status);
    if (comment === null) return;
    const res = await apiCall(`/cr/approvals/${approvalId}`, 'PUT', { status, comment });
    if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить решение.'));
    crReloadCard();
}

// null = cancelled. A comment is optional for "approved" and required for notes / rejection.
async function crAskDecisionComment(status) {
    if (status === 'pending') return '';
    const title = { approved: 'Комментарий к согласованию (можно оставить пустым)', approved_with_notes: 'Замечания', rejected: 'Причина отклонения' }[status];
    const comment = await crPromptText(title);
    if (comment === null || comment || status === 'approved') return comment;
    await customAlert(status === 'rejected' ? 'Напиши причину отклонения.' : 'Напиши замечания.');
    return null;
}

async function crDeleteApproval(approvalId) {
    if (!(await customConfirm('Удалить строку из листа согласования?'))) return;
    await apiCall(`/cr/approvals/${approvalId}`, 'DELETE');
    crReloadCard();
}

function crTemplateMatchText(t) {
    const org = crState.counterparties.find(p => Number(p.id) === Number(t.org_id));
    const kind = crState.docTypes.find(d => Number(d.id) === Number(t.doc_type_id));
    if (!org && !kind) return '<span class="cr-muted">нет, только вручную</span>';
    return crEsc([org ? org.short_name || org.name : 'любая организация', kind ? kind.name : 'любой вид'].join(' · '));
}

async function crOpenApprovalTemplates() {
    await Promise.all([crLoadCounterparties(), crLoadDocTypes()]);
    const res = await apiCall('/cr/approval_templates');
    const templates = crFail(res) ? [] : res;
    const inCard = !!crState.card;
    let editingId = 0;
    let people = [];
    const modal = crModal('Шаблоны листа согласования', `
        <p class="cr-hint">Шаблон — готовый список согласующих по порядку (например: юрист → бухгалтерия → директор). «Применить» добавит их всех в этот договор. Если у шаблона указаны организация и вид договора, он сам заполнит лист согласования у каждого нового такого договора.</p>
        <div class="cr-table-wrap cr-table-wrap--modal">
            <table class="cr-table"><thead><tr><th>Шаблон</th><th>Подставляется сам</th><th>Согласующие</th><th></th></tr></thead>
            <tbody>${templates.length ? templates.map(t => `
                <tr><td><strong>${crEsc(t.name)}</strong></td><td class="cr-wrap">${crTemplateMatchText(t)}</td><td class="cr-wrap">${t.rows.map(r => crEsc([r.approver, r.position].filter(Boolean).join(', '))).join(' → ')}</td>
                <td class="cr-actions">${inCard ? `<button type="button" data-apply="${t.id}">Применить</button>` : ''}<button type="button" data-edit="${t.id}">Изменить</button><button type="button" class="cr-link-danger" data-del="${t.id}">Удалить</button></td></tr>`).join('')
                : '<tr><td colspan="4" class="cr-empty">Шаблонов пока нет. Создай первый ниже.</td></tr>'}</tbody></table>
        </div>
        ${inCard ? '<label class="cr-form-label">Срок согласования для применяемого шаблона<input class="cr-input cr-input--narrow" type="date" id="crTplDue"></label>' : ''}
        <div class="cr-section-title" id="crTplTitle">Новый шаблон</div>
        <div class="cr-form-grid cr-form-grid--2">
            <label class="cr-span-2">Название шаблона<input class="cr-input" id="crTplName" placeholder="Например: Договор продажи — стандарт"></label>
            <label>Подставлять для нашей организации<select class="cr-input" id="crTplOrg">${crOrgOptions(0).replace('— выбери организацию —', '— любая / не подставлять —')}</select></label>
            <label>и вида договора<select class="cr-input" id="crTplKind">${crKindOptions(0).replace('— выбери вид договора —', '— любой / не подставлять —')}</select></label>
            <label class="cr-span-2">Добавить сотрудника
                <span class="cr-input-row"><select class="cr-input" id="crTplUser">${crUserOptions('', '— выбери сотрудника —')}</select><button class="btn-secondary" type="button" data-act="add-user">+ Добавить</button></span>
            </label>
        </div>
        <ol class="cr-tpl-people" id="crTplPeople"></ol>
        <div class="cr-toolbar-group">
            <button class="btn-primary" type="button" data-act="save">Сохранить шаблон</button>
            <button class="btn-secondary" type="button" data-act="new">Очистить</button>
            ${inCard ? '<button class="btn-secondary" type="button" data-act="from-card">Взять согласующих из этого договора</button>' : ''}
        </div>`, '', { wide: true });
    const userName = email => { const u = crState.users.find(x => String(x.email).toLowerCase() === email); return u ? crUserLabel(u) : email; };
    const renderPeople = () => {
        modal.querySelector('#crTplPeople').innerHTML = people.length ? people.map((email, i) => `
            <li><span>${crEsc(userName(email))}</span>
                <button type="button" data-up="${i}" ${i ? '' : 'disabled'} title="Выше">↑</button>
                <button type="button" data-down="${i}" ${i < people.length - 1 ? '' : 'disabled'} title="Ниже">↓</button>
                <button type="button" class="cr-link-danger" data-remove="${i}">Убрать</button></li>`).join('')
            : '<li class="cr-muted">Сотрудники не добавлены.</li>';
        modal.querySelectorAll('[data-remove]').forEach(b => b.onclick = () => { people.splice(Number(b.dataset.remove), 1); renderPeople(); });
        modal.querySelectorAll('[data-up]').forEach(b => b.onclick = () => { const i = Number(b.dataset.up); [people[i - 1], people[i]] = [people[i], people[i - 1]]; renderPeople(); });
        modal.querySelectorAll('[data-down]').forEach(b => b.onclick = () => { const i = Number(b.dataset.down); [people[i + 1], people[i]] = [people[i], people[i + 1]]; renderPeople(); });
    };
    const edit = template => {
        editingId = template ? template.id : 0;
        people = template ? template.rows.map(r => String(r.approver_email || '').toLowerCase()).filter(Boolean) : [];
        modal.querySelector('#crTplName').value = template ? template.name : '';
        modal.querySelector('#crTplOrg').value = String(template ? Number(template.org_id || 0) : 0);
        modal.querySelector('#crTplKind').value = String(template ? Number(template.doc_type_id || 0) : 0);
        modal.querySelector('#crTplTitle').textContent = template ? `Изменение шаблона «${template.name}»` : 'Новый шаблон';
        renderPeople();
    };
    modal.querySelector('[data-act="add-user"]').onclick = () => {
        const email = modal.querySelector('#crTplUser').value;
        if (!email) return customAlert('Выбери сотрудника.');
        if (people.includes(email)) return customAlert('Этот сотрудник уже в шаблоне.');
        people.push(email);
        renderPeople();
    };
    modal.querySelector('[data-act="new"]').onclick = () => edit(null);
    modal.querySelector('[data-act="from-card"]')?.addEventListener('click', () => {
        crState.card.approvals.map(a => String(a.approver_email || '').toLowerCase()).filter(Boolean).forEach(email => { if (!people.includes(email)) people.push(email); });
        renderPeople();
    });
    modal.querySelector('[data-act="save"]').onclick = async () => {
        const name = modal.querySelector('#crTplName').value.trim();
        if (!name) return customAlert('Укажи название шаблона.');
        if (!people.length) return customAlert('Добавь в шаблон хотя бы одного сотрудника.');
        const r = await apiCall('/cr/approval_templates', 'POST', {
            id: editingId, name, emails: people,
            org_id: Number(modal.querySelector('#crTplOrg').value), doc_type_id: Number(modal.querySelector('#crTplKind').value),
        });
        if (crFail(r)) return customAlert(crErrorText(r, 'Не удалось сохранить шаблон.'));
        modal.closeModal();
        showToast('Согласования', 'Шаблон сохранён');
        crOpenApprovalTemplates();
    };
    modal.querySelectorAll('[data-edit]').forEach(btn => btn.onclick = () => edit(templates.find(t => t.id === Number(btn.dataset.edit))));
    modal.querySelectorAll('[data-apply]').forEach(btn => btn.onclick = async () => {
        const r = await apiCall(`/cr/contracts/${crState.card.id}/approvals/apply_template`, 'POST', { template_id: Number(btn.dataset.apply), due_date: modal.querySelector('#crTplDue').value });
        if (crFail(r)) return customAlert(crErrorText(r, 'Не удалось применить шаблон.'));
        modal.closeModal();
        crReloadCard();
    });
    modal.querySelectorAll('[data-del]').forEach(btn => btn.onclick = async () => {
        if (!(await customConfirm('Удалить шаблон?'))) return;
        await apiCall(`/cr/approval_templates/${btn.dataset.del}`, 'DELETE');
        modal.closeModal();
        crOpenApprovalTemplates();
    });
    renderPeople();
}

function crExportApprovals() {
    if (typeof XLSX === 'undefined') return customAlert('Выгрузка сейчас недоступна.');
    const rows = crState.card.approvals.map((a, i) => ({
        '№': i + 1, 'Дата согласования': a.decided_at ? new Date(a.decided_at * 1000).toLocaleString('ru-RU') : '',
        'Согласующий': a.approver, 'Отдел': a.department, 'Должность': a.position, 'Срок': crDate(a.due_date),
        'Состояние': CR_APPROVAL_LABELS[a.status] || a.status, 'Комментарий': a.comment,
    }));
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.json_to_sheet(rows), 'Согласования');
    XLSX.writeFile(book, `Согласования ${crState.card.number.replace(/[\\/:*?"<>|]/g, '_')}.xlsx`);
}

// ---- files

function crFilesSectionHtml(c) {
    return crFileBlockHtml(c, 'files');
}

// The same uploader serves «Файлы договора» and «Спецификации»; files remember their section.
function crFileBlockHtml(c, section) {
    const size = bytes => bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} МБ` : `${Math.max(1, Math.round(bytes / 1024))} КБ`;
    const files = c.files.filter(f => (f.section || 'files') === section);
    return `
        <div class="cr-section-title">${section === 'specs' ? 'Файлы спецификаций' : 'Файлы договора'}</div>
        <div class="cr-form-grid cr-form-grid--party">
            <label class="cr-span-2">Название файла<input class="cr-input" id="crFileTitle-${section}" placeholder="${section === 'specs' ? 'Например: Спецификация № 1 к договору' : 'Например: Договор, подписанный обеими сторонами'}"></label>
            <label class="btn-primary cr-upload">Выбрать и загрузить файл<input type="file" multiple onchange="crUploadFiles(this, '${section}')"></label>
        </div>
        <p class="cr-muted">До 25 МБ на файл. Если название не указать, будет имя файла. Текст из PDF, DOCX и TXT индексируется — по нему работает поиск «По файлам» в реестре.</p>
        <div class="cr-table-wrap">
            <table class="cr-table"><thead><tr><th>Название</th><th>Файл</th><th>Размер</th><th>Загрузил</th><th>Дата</th><th></th></tr></thead>
            <tbody>${files.length ? files.map(f => `
                <tr>
                    <td class="cr-wrap"><a href="${crEsc(f.file_url)}" target="_blank" rel="noopener">${crEsc(f.title || f.filename)}</a></td>
                    <td class="cr-wrap">${crEsc(f.filename)}</td>
                    <td>${size(Number(f.size_bytes || 0))}</td><td>${crEsc(f.uploaded_by)}</td>
                    <td>${new Date(f.created_at * 1000).toLocaleString('ru-RU')}</td>
                    <td><button class="cr-link-danger" type="button" onclick="crDeleteFile(${f.id})">Удалить</button></td>
                </tr>`).join('') : '<tr><td colspan="6" class="cr-empty">Файлов пока нет.</td></tr>'}</tbody></table>
        </div>`;
}

async function crUploadFiles(input, section = 'files') {
    const files = [...(input.files || [])];
    const title = (document.getElementById(`crFileTitle-${section}`)?.value || '').trim();
    for (const file of files) {
        const form = new FormData();
        form.append('file', file);
        form.append('title', title);
        form.append('section', section);
        const res = await apiCall(`/cr/contracts/${crState.card.id}/files`, 'POST', form);
        if (crFail(res)) customAlert(`${file.name}: ${crErrorText(res, 'не загрузился')}`);
    }
    input.value = '';
    crReloadCard();
}

async function crDeleteFile(fileId) {
    if (!(await customConfirm('Удалить файл из договора?'))) return;
    await apiCall(`/cr/files/${fileId}`, 'DELETE');
    crReloadCard();
}

// ---- print

function crPrintWindow(title, html, landscape = false, bare = false) {
    const win = window.open('', '_blank');
    if (!win) return customAlert('Браузер заблокировал окно печати. Разреши всплывающие окна для сайта.');
    const base = bare ? '' : `body{font:13px/1.45 Arial,sans-serif;color:#111;margin:24px}h1{font-size:18px}table{border-collapse:collapse;width:100%;margin:10px 0}
        td,th{border:1px solid #999;padding:5px 7px;text-align:left;vertical-align:top}th{background:#f1f1f1}.k{width:34%;color:#444}${landscape ? '@page{size:landscape}' : ''}`;
    win.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>${crEsc(title)}</title><style>${base}</style></head>
        <body>${html}<script>window.onload=()=>window.print()<\/script></body></html>`);
    win.document.close();
}

function crPrintCard() {
    if (crState.cardSection === 'main') crCollectMain();
    const c = crState.card;
    const row = (k, v) => v ? `<tr><td class="k">${k}</td><td>${crEsc(v)}</td></tr>` : '';
    const custom = c.custom || {};
    crPrintWindow(`Договор ${c.number}`, `<h1>Карточка договора № ${crEsc(c.number)}</h1><table>
        ${row('Тип документа', c.doc_type_name)}${row('Статус', CR_STATUSES[c.status])}${row('Дата создания', crDate(c.created_date))}${row('Дата заключения', crDate(c.concluded_date))}
        ${row('Дата окончания', c.indefinite ? 'бессрочный' : crDate(c.end_date))}${row('Входящий номер', c.incoming_number)}${row('Доп. номер', c.extra_number)}
        ${row('Сумма', `${crMoney(c.amount)} ${c.currency}`)}${row('НДС', Number(c.vat_enabled) ? `${c.vat_rate}% — ${crMoney(c.vat_amount)}` : 'без НДС')}
        ${row('Ответственный', c.responsible)}${row('Инициатор', c.initiator)}
        ${CR_MAIN_TABS.map(([key, label]) => row(label, c[key])).join('')}
        ${crState.params.map(p => row(p.name, custom[String(p.id)])).join('')}</table>
        <h1>Стороны</h1><table><tr><th>Контрагент</th><th>Роль</th><th>ИНН</th></tr>
        ${c.parties.map(p => `<tr><td>${crEsc(p.name)}</td><td>${crEsc(p.role)}</td><td>${crEsc(p.inn)}</td></tr>`).join('')}</table>`);
}

function crPrintApprovals() {
    const c = crState.card;
    crPrintWindow(`Лист согласования ${c.number}`, `<h1>Лист согласования договора № ${crEsc(c.number)}</h1>
        <p>${crEsc(c.doc_type_name || '')}${c.parties.length ? ` · ${c.parties.map(p => crEsc(p.name)).join(', ')}` : ''}</p>
        <table><tr><th>№</th><th>Согласующий</th><th>Отдел</th><th>Должность</th><th>Состояние</th><th>Дата</th><th>Комментарий</th><th>Подпись</th></tr>
        ${c.approvals.map((a, i) => `<tr><td>${i + 1}</td><td>${crEsc(a.approver)}</td><td>${crEsc(a.department)}</td><td>${crEsc(a.position)}</td>
        <td>${CR_APPROVAL_LABELS[a.status] || ''}</td><td>${a.decided_at ? new Date(a.decided_at * 1000).toLocaleString('ru-RU') : ''}</td><td>${crEsc(a.comment)}</td><td></td></tr>`).join('')}</table>`);
}

// ---------- contract view (read-only summary) ----------

function crDaysLeft(c) {
    if (Number(c.indefinite)) return { text: 'бессрочный', cls: 'ok' };
    if (!c.end_date) return null;
    const days = Math.round((new Date(`${c.end_date}T00:00:00`) - new Date(`${crToday()}T00:00:00`)) / 86400000);
    if (['executed', 'terminated', 'archive'].includes(c.status)) return { text: `до ${crDate(c.end_date)}`, cls: 'muted' };
    if (days < 0) return { text: `просрочен на ${-days} дн.`, cls: 'bad' };
    if (days <= Math.max(Number(c.notify_days || 0), 30)) return { text: `осталось ${days} дн.`, cls: 'warn' };
    return { text: `осталось ${days} дн.`, cls: 'ok' };
}

function crViewHtml(c) {
    const facts = (rows) => {
        const filled = rows.filter(([, v]) => v !== '' && v !== null && v !== undefined && v !== false);
        return filled.length ? `<dl class="crv-facts">${filled.map(([k, v]) => `<div><dt>${k}</dt><dd>${v === true ? 'да' : crEsc(v)}</dd></div>`).join('')}</dl>` : '';
    };
    const block = (title, body) => body ? `<section class="crv-block"><h3>${title}</h3>${body}</section>` : '';
    const kinds = { other: 'Другой', expense: 'Расходный', income: 'Доходный' };
    const days = crDaysLeft(c);
    const vat = Number(c.vat_enabled) ? Number(c.vat_amount || 0) : 0;
    const flags = [
        Number(c.framework) && 'Рамочный', Number(c.indefinite) && 'Бессрочный', Number(c.prolongation) && `Пролонгация${c.prolongation_terms ? `: ${c.prolongation_terms}` : ''}`,
        Number(c.payment_deferral) && 'Отсрочка платежа', Number(c.internal_only) && 'Для служебного пользования', Number(c.flagged) && 'Отмечен в реестре',
    ].filter(Boolean);

    const parties = c.parties.length ? `<div class="crv-parties">${c.parties.map(p => `
        <div class="crv-party"><span class="crv-role">${crEsc(p.role || 'Сторона')}</span><strong>${crEsc(p.short_name || p.name)}</strong>
        <small>${[p.inn && `ИНН ${crEsc(p.inn)}`, p.kpp && `КПП ${crEsc(p.kpp)}`].filter(Boolean).join(' · ')}</small>
        ${p.legal_address ? `<small>${crEsc(p.legal_address)}</small>` : ''}</div>`).join('')}</div>` : '';

    const signing = facts([
        ['На подписании у контрагента', Number(c.on_counterparty_signing) ? true : ''], ['Передан на подпись', crDate(c.sent_for_signing_date)],
        ['Подписан', Number(c.signed) ? (crDate(c.signed_date) || true) : ''], ['Способ подписания', c.signing_method],
        ['На рассмотрении у контрагента', Number(c.on_counterparty_review) ? true : ''], ['Отправлен контрагенту', crDate(c.sent_to_counterparty_date)],
        ['Статус оригинала', c.original_status],
    ]);

    const texts = CR_MAIN_TABS.filter(([key]) => String(c[key] || '').trim()).map(([key, label]) =>
        `<div class="crv-text"><h4>${label}</h4><p>${crEsc(c[key]).replace(/\n/g, '<br>')}</p></div>`).join('');

    const custom = c.custom || {};
    const params = facts(crState.params.map(p => [crEsc(p.name), p.field_type === 'date' ? crDate(custom[String(p.id)]) : (custom[String(p.id)] || '')]));

    const approved = c.approvals.filter(a => a.status === 'approved' || a.status === 'approved_with_notes').length;
    const approvals = c.approvals.length ? `
        <div class="crv-progress"><span style="width:${Math.round(approved / c.approvals.length * 100)}%"></span></div>
        <p class="crv-sub">Согласовано ${approved} из ${c.approvals.length}</p>
        <table class="crv-table"><tr><th>Согласующий</th><th>Должность</th><th>Состояние</th><th>Дата решения</th><th>Комментарий</th></tr>
        ${c.approvals.map(a => `<tr><td>${crEsc(a.approver)}</td><td>${crEsc([a.position, a.department].filter(Boolean).join(', '))}</td>
        <td><span class="cr-status cr-status--${a.status}">${CR_APPROVAL_LABELS[a.status] || a.status}</span></td>
        <td>${a.decided_at ? new Date(a.decided_at * 1000).toLocaleString('ru-RU') : (a.due_date ? `срок ${crDate(a.due_date)}` : '')}</td><td>${crEsc(a.comment)}</td></tr>`).join('')}</table>` : '';

    const money = crProfitData(c);
    const payments = c.items.payments || [];
    const finance = (payments.length || money.expenses || money.supplements) ? `
        <div class="crv-kpis">
            <div><span>Оплачено (факт)</span><strong>${crMoney(money.payIn)}</strong></div>
            <div><span>Ожидается (план)</span><strong>${crMoney(money.planIn)}</strong></div>
            <div><span>Расходы</span><strong>${crMoney(money.expenses)}</strong></div>
            <div><span>${c.kind === 'expense' ? 'Итого расходов' : 'Прибыль'}</span><strong class="${money.profit < 0 ? 'cr-neg' : 'cr-pos'}">${crMoney(money.profit)}</strong></div>
        </div>` : '';

    const itemTables = Object.entries(CR_ITEM_SECTIONS).filter(([key]) => key !== 'access' && (c.items[key] || []).length).map(([key, schema]) =>
        block(`${schema.title} <span class="crv-count">${c.items[key].length}</span>`, `<table class="crv-table"><tr>${schema.cols.map(col => `<th>${col[1]}</th>`).join('')}</tr>
            ${c.items[key].map(r => `<tr>${schema.cols.map(col => `<td class="${col[2] === 'money' ? 'cr-num' : ''}">${crItemCell(col, r[col[0]])}</td>`).join('')}</tr>`).join('')}</table>`)).join('');

    const fileList = list => list.length ? `<ul class="crv-files">${list.map(f => `<li><a href="${crEsc(f.file_url)}" target="_blank" rel="noopener">${crEsc(f.title || f.filename)}</a><small>${crEsc(f.uploaded_by)} · ${new Date(f.created_at * 1000).toLocaleDateString('ru-RU')}</small></li>`).join('')}</ul>` : '';
    const contractFiles = fileList(c.files.filter(f => (f.section || 'files') === 'files'));
    const otherFiles = fileList(c.files.filter(f => (f.section || 'files') !== 'files'));
    const access = (c.items.access || []).length ? `<p class="crv-sub">Доступ ограничен: ${(c.items.access || []).map(r => crItemCell(CR_ITEM_SECTIONS.access.cols[0], r.user) + (r.level === 'edit' ? ' (изменение)' : ' (просмотр)')).join(', ')}</p>` : '';

    return `
        <div class="crv">
            <header class="crv-hero">
                <div>
                    <div class="crv-eyebrow">${crEsc(c.doc_type_name || 'Договор')}${c.folder_name ? ` · папка «${crEsc(c.folder_name)}»` : ''}</div>
                    <h2>Договор № ${crEsc(c.number)}</h2>
                    <div class="crv-tags">
                        <span class="cr-pill cr-pill--${crEsc(c.status)}">${CR_STATUSES[c.status] || ''}</span>
                        <span class="crv-tag">${kinds[c.kind] || 'Другой'}</span>
                        ${days ? `<span class="crv-tag crv-tag--${days.cls}">${days.text}</span>` : ''}
                        ${flags.map(f => `<span class="crv-tag">${crEsc(f)}</span>`).join('')}
                    </div>
                </div>
                <div class="crv-sum">
                    <strong>${crMoney(c.amount)} ${crEsc(c.currency === 'RUB' ? '₽' : c.currency)}</strong>
                    <small>${Number(c.vat_enabled) ? `в т.ч. НДС ${Number(c.vat_rate)}%: ${crMoney(vat)} · без НДС ${crMoney(c.amount_without_vat)}` : 'без НДС'}</small>
                </div>
            </header>
            ${access}
            ${block('Стороны договора', parties)}
            ${block('Файлы договора', contractFiles)}
            ${block('Реквизиты', facts([
                ['Дата создания', crDate(c.created_date)], ['Дата заключения', crDate(c.concluded_date)],
                ['Дата окончания', Number(c.indefinite) ? 'бессрочный' : crDate(c.end_date)], ['Входящий номер', c.incoming_number],
                ['Дополнительный номер', c.extra_number], ['Номер гос. регистрации', c.gov_reg_number], ['Порядковый номер', c.seq_no || ''],
                ['Ответственный', c.responsible], ['Инициатор', c.initiator], ['Тендер', c.tender], ['Категория', c.category],
                ['Уведомление об окончании', Number(c.notify_enabled) ? `за ${c.notify_days || 0} дн.${c.notify_date ? `, ${crDate(c.notify_date)}` : ''}` : ''],
            ]))}
            ${block('Подписание', signing)}
            ${texts ? block('Условия и описание', `<div class="crv-texts">${texts}</div>`) : ''}
            ${block('Пользовательские параметры', params)}
            ${block('Согласование', approvals)}
            ${block('Финансы', finance)}
            ${itemTables}
            ${block('Файлы документов и спецификаций', otherFiles)}
            <p class="crv-sub">ID ${c.id}${c.updated_at ? ` · изменён ${new Date(c.updated_at * 1000).toLocaleString('ru-RU')}` : ''}${c.updated_by ? ` · ${crEsc(c.updated_by)}` : ''}</p>
        </div>`;
}

let crViewOpening = 0;

async function crOpenView(contractId) {
    // A fast repeated double click must not open the same contract twice.
    if (crViewOpening === contractId) return;
    crViewOpening = contractId;
    let c;
    try {
        [c] = await Promise.all([apiCall(`/cr/contracts/${contractId}`), crLoadParams(), crLoadUsers()]);
    } finally {
        setTimeout(() => { crViewOpening = 0; }, 600);
    }
    if (crFail(c)) return customAlert(crErrorText(c, 'Не удалось открыть договор.'));
    const canEdit = c.access_level === 'edit';
    const myPending = c.approvals.find(a => a.status === 'pending' && crIsMe(a.approver_email));
    const decide = myPending ? `<span class="crv-decide">Ваше решение:
         <button class="btn-primary" type="button" data-decide="approved">Согласовать</button>
         <button class="btn-secondary" type="button" data-decide="approved_with_notes">С замечаниями</button>
         <button class="btn-secondary" type="button" data-decide="rejected">Отклонить</button></span>` : '';
    const modal = crModal(`Договор № ${c.number}`, crViewHtml(c),
        `${decide}<button class="btn-secondary" type="button" data-act="print">Печать</button>
         <button class="btn-secondary" type="button" data-act="close">Закрыть</button>
         ${canEdit ? '<button class="btn-primary" type="button" data-act="edit">Изменить</button>' : '<span class="cr-muted">Только просмотр</span>'}`,
        { wide: true });
    modal.querySelector('.cr-modal').classList.add('cr-modal--view');
    modal.querySelector('[data-act="close"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="print"]').onclick = () => crPrintView(c);
    modal.querySelector('[data-act="edit"]')?.addEventListener('click', () => { modal.closeModal(); crOpenCard(c.id); });
    modal.querySelectorAll('[data-decide]').forEach(btn => btn.addEventListener('click', async () => {
        const status = btn.dataset.decide;
        const comment = await crAskDecisionComment(status);
        if (comment === null) return;
        const res = await apiCall(`/cr/approvals/${myPending.id}`, 'PUT', { status, comment });
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить решение.'));
        modal.closeModal();
        showToast('Согласование', 'Решение сохранено');
        renderContractRegistry();
        crOpenView(c.id);
    }));
}

function crPrintView(c) {
    const win = window.open('', '_blank');
    if (!win) return customAlert('Браузер заблокировал окно печати. Разреши всплывающие окна для сайта.');
    win.document.write(`<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Договор ${crEsc(c.number)}</title>
        <link rel="stylesheet" href="/static/styles/contract_registry.css?v=6"><style>body{margin:24px;font:13px/1.45 Arial,sans-serif;color:#18212b;background:#fff}</style></head>
        <body>${crViewHtml(c)}<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script></body></html>`);
    win.document.close();
}

async function crViewFromCard() {
    if (crState.cardDirty) {
        await crSaveCard();
        if (crState.cardDirty) return;
    }
    const id = crState.card.id;
    crState.cardModal.requestClose();
    crOpenView(id);
}

// ---------- counterparties ----------

function crSwitchPageTab(tab) {
    crState.pageTab = tab;
    const isContracts = tab === 'contracts';
    document.getElementById('crTabContracts')?.classList.toggle('active', isContracts);
    document.getElementById('crTabCounterparties')?.classList.toggle('active', !isContracts);
    ['crPanelContracts', 'crActionsContracts'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = !isContracts; });
    ['crPanelCounterparties', 'crActionsCounterparties'].forEach(id => { const el = document.getElementById(id); if (el) el.hidden = isContracts; });
    const status = document.getElementById('crInnStatus');
    if (status) status.textContent = '';
    if (isContracts) renderContractRegistry();
    else renderCounterparties();
}

async function renderCounterparties() {
    await crLoadCounterparties();
    crRenderCounterparties();
}

function crRenderCounterparties() {
    const body = document.getElementById('crCounterpartyBody');
    if (!body) return;
    const query = (document.getElementById('crCounterpartySearch')?.value || '').trim().toLowerCase();
    const rows = crState.counterparties.filter(p => !query || `${p.name} ${p.short_name} ${p.inn} ${p.ogrn}`.toLowerCase().includes(query));
    body.innerHTML = rows.length ? rows.map(p => `
        <tr onclick="crOpenCounterparty(${p.id})">
            <td><strong>${crEsc(p.short_name || p.name)}</strong>${Number(p.is_own) ? ' <span class="cr-badge">наша</span>' : ''}${p.short_name && p.short_name !== p.name ? `<div class="cr-muted">${crEsc(p.name)}</div>` : ''}</td>
            <td>${crEsc(p.inn)}</td><td>${crEsc(p.kpp)}</td><td>${crEsc(p.ogrn)}</td><td class="cr-wrap">${crEsc(p.legal_address)}</td>
            <td>${crEsc(p.director)}</td><td>${crEsc(p.status)}</td><td class="cr-num">${p.contracts_count || 0}</td>
        </tr>`).join('') : `<tr><td colspan="8" class="cr-empty">${query ? 'Ничего не найдено.' : 'Контрагентов пока нет. Найди организацию по ИНН или добавь вручную.'}</td></tr>`;
}

async function crLookupInn() {
    const input = document.getElementById('crInnQuery');
    const status = document.getElementById('crInnStatus');
    const inn = (input?.value || '').replace(/\D+/g, '');
    if (inn.length !== 10 && inn.length !== 12) {
        status.textContent = 'ИНН должен содержать 10 или 12 цифр.';
        return;
    }
    const existing = crState.counterparties.find(p => p.inn === inn);
    if (existing) {
        status.textContent = 'Такой контрагент уже есть в справочнике.';
        return crOpenCounterparty(existing.id);
    }
    status.textContent = 'Ищем…';
    const res = await apiCall(`/cr/counterparties/lookup?inn=${encodeURIComponent(inn)}`);
    if (crFail(res)) {
        status.textContent = crErrorText(res, 'Не удалось найти организацию.');
        if (res && res.error === 'integration_not_configured') crOpenCounterparty(0, null, { inn });
        return;
    }
    status.textContent = `Найдено: ${res.counterparty.name}`;
    crOpenCounterparty(0, null, res.counterparty);
}

async function crOpenCounterparty(id, onSaved = null, prefill = null) {
    if (!crState.counterparties.length) await crLoadCounterparties();
    const p = id ? crState.counterparties.find(item => item.id === id) : { ...(prefill || {}) };
    if (!p) return customAlert('Контрагент не найден.');
    // data-forms: which legal forms show the field; data-labels: per-form caption (ul|ip|fl|foreign).
    const f = (label, name, forms, extra = '', cls = '') => `<label class="${cls}" data-forms="${forms}" data-labels="${crEsc(label)}"><span class="cr-cp-label"></span><input class="cr-input" data-cp="${name}" value="${crEsc(p[name] || '')}" ${extra}></label>`;
    const form = p.legal_form || (String(p.inn || '').length === 12 ? 'ip' : 'ul');
    const modal = crModal(id ? 'Карточка контрагента' : 'Новый контрагент', `
        <div class="cr-form-grid cr-form-grid--2">
            <label class="cr-span-2">Юридическая форма<select class="cr-input" data-cp="legal_form">
                ${[['ul', 'Организация (юрлицо РФ)'], ['ip', 'Индивидуальный предприниматель'], ['fl', 'Физическое лицо'], ['foreign', 'Иностранная компания']]
                    .map(([v, t]) => `<option value="${v}" ${v === form ? 'selected' : ''}>${t}</option>`).join('')}
            </select></label>
            <label class="cr-span-2" data-forms="ul,ip,fl" data-labels="ИНН|ИНН (12 цифр)|ИНН (если есть)"><span class="cr-cp-label"></span><span class="cr-input-row"><input class="cr-input" data-cp="inn" value="${crEsc(p.inn || '')}" inputmode="numeric" maxlength="12"><button class="btn-secondary" type="button" data-act="lookup">Заполнить по ИНН</button></span></label>
            ${f('Полное наименование|ФИО предпринимателя|ФИО полностью|Наименование', 'name', 'ul,ip,fl,foreign', '', 'cr-span-2')}
            ${f('Краткое наименование|Краткое наименование (ИП Иванов И.И.)||Краткое наименование', 'short_name', 'ul,ip,foreign')}
            ${f('Страна', 'country', 'foreign')}
            ${f('КПП', 'kpp', 'ul', 'maxlength="9"')}
            ${f('ОГРН|ОГРНИП||Регистрационный номер', 'ogrn', 'ul,ip,foreign', 'maxlength="40"')}
            ${f('Руководитель|||Руководитель', 'director', 'ul,foreign')}
            ${f('Паспорт: серия, номер, кем и когда выдан', 'passport', 'fl', '', 'cr-span-2')}
            ${f('Юридический адрес|Адрес регистрации|Адрес регистрации|Адрес', 'legal_address', 'ul,ip,fl,foreign', '', 'cr-span-2')}
            ${f('Телефон', 'phone', 'ul,ip,fl,foreign')}
            ${f('Email', 'email', 'ul,ip,fl,foreign')}
            ${f('Статус', 'status', 'ul,ip,foreign')}
            <label class="cr-check" data-forms="ul,ip,foreign"><input type="checkbox" data-cp="is_own" ${Number(p.is_own) ? 'checked' : ''}> Наша организация</label>
            <label class="cr-span-2">Примечание<textarea class="cr-input" data-cp="note" rows="3">${crEsc(p.note || '')}</textarea></label>
        </div>
        <p class="cr-muted" data-act="lookup-status"></p>`,
        `${id ? '<button class="btn-secondary cr-left" type="button" data-act="delete">Удалить</button>' : ''}
         <button class="btn-secondary" type="button" data-act="cancel">Отмена</button>
         <button class="btn-primary" type="button" data-act="save">Сохранить</button>`, { wide: true });
    const formSelect = modal.querySelector('[data-cp="legal_form"]');
    const applyForm = () => {
        const current = formSelect.value;
        const index = ['ul', 'ip', 'fl', 'foreign'].indexOf(current);
        modal.querySelectorAll('[data-forms]').forEach(el => {
            el.style.display = el.dataset.forms.split(',').includes(current) ? '' : 'none';
            const caption = el.querySelector('.cr-cp-label');
            if (caption) {
                const labels = el.dataset.labels.split('|');
                caption.textContent = labels[index] || labels[0];
            }
        });
    };
    formSelect.addEventListener('change', applyForm);
    applyForm();
    const values = () => {
        const out = {};
        modal.querySelectorAll('[data-cp]').forEach(el => {
            if (el.closest('[data-forms]')?.style.display === 'none') return;
            out[el.dataset.cp] = el.type === 'checkbox' ? (el.checked ? 1 : 0) : el.value.trim();
        });
        return out;
    };
    modal.querySelector('[data-act="cancel"]').onclick = () => modal.closeModal();
    modal.querySelector('[data-act="lookup"]').onclick = async () => {
        const statusEl = modal.querySelector('[data-act="lookup-status"]');
        const inn = values().inn.replace(/\D+/g, '');
        statusEl.textContent = 'Ищем…';
        const res = await apiCall(`/cr/counterparties/lookup?inn=${encodeURIComponent(inn)}`);
        if (crFail(res)) { statusEl.textContent = crErrorText(res, 'Не найдено.'); return; }
        if (inn.length === 12 && formSelect.value === 'ul') { formSelect.value = 'ip'; applyForm(); }
        Object.entries(res.counterparty).forEach(([key, value]) => {
            const el = modal.querySelector(`[data-cp="${key}"]`);
            if (el && value) el.value = value;
        });
        statusEl.textContent = 'Реквизиты заполнены. Проверь и сохрани.';
    };
    modal.querySelector('[data-act="save"]').onclick = async () => {
        const payload = values();
        if (!payload.name) return customAlert(['ip', 'fl'].includes(payload.legal_form) ? 'Укажи ФИО.' : 'Укажи наименование контрагента.');
        const res = await apiCall(id ? `/cr/counterparties/${id}` : '/cr/counterparties', id ? 'PUT' : 'POST', payload);
        if (res && res.error === 'duplicate' && res.id) {
            modal.closeModal();
            await crLoadCounterparties();
            if (onSaved) { showToast('Контрагенты', 'Такой контрагент уже был в справочнике — выбран он'); return onSaved(res.id); }
            customAlert('Такой контрагент уже есть в справочнике — открываю его карточку.');
            return crOpenCounterparty(res.id);
        }
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось сохранить контрагента.'));
        modal.closeModal();
        showToast('Контрагенты', 'Сохранено');
        await crLoadCounterparties();
        crRenderCounterparties();
        if (onSaved) onSaved(id || res.id);
    };
    const deleteBtn = modal.querySelector('[data-act="delete"]');
    if (deleteBtn) deleteBtn.onclick = async () => {
        if (!(await customConfirm('Удалить контрагента из справочника?'))) return;
        const res = await apiCall(`/cr/counterparties/${id}`, 'DELETE');
        if (crFail(res)) return customAlert(crErrorText(res, 'Не удалось удалить контрагента.'));
        modal.closeModal();
        await crLoadCounterparties();
        crRenderCounterparties();
    };
}

// Ссылка «На новой вкладке» (#cr=ID): открываем реестр при старте приложения.
try {
    // "Контрагенты" used to be a separate page; it now lives inside "Договоры".
    if (localStorage.getItem('korda_last_view') === 'counterparties') localStorage.setItem('korda_last_view', 'contract360');
} catch (e) { /* storage blocked */ }
if (/^#cr=\d+$/.test(location.hash || '')) {
    try { localStorage.setItem('korda_last_view', 'contract360'); } catch (e) { /* storage blocked: user lands on default view */ }
}

Object.assign(window, {
    renderContractRegistry, renderCounterparties, crSelectFolder, crSetPeriod, crScheduleSearch, crSelectRow, crToggleCheck, crSortBy, crHeaderClick, crResetColumns,
    crOpenSelected, crEditSelected, crOpenView, crViewFromCard, crOpenInNewTab, crCopySelected, crDeleteSelected, crBulkStatus, crExport, crToggleExportMenu, crAddFolder,
    crRenameFolder, crDeleteFolder, crOpenDocTypes, crOpenCreate, crOpenCard, crSwitchSection, crSwitchMainTab, crAddParty,
    crUpdateParty, crDeleteParty, crExportParties, crPrintEnvelope, crAddApproval, crDecide, crDeleteApproval, crOpenApprovalsReport,
    crOpenApprovalTemplates, crExportApprovals, crTickDepartment, crUploadFiles, crDeleteFile, crPrintApprovals, crRenderCounterparties,
    crLookupInn, crOpenCounterparty, crSwitchPageTab, crAfterCounterpartyCreated, crSetStatusFilter, crToggleMine, crToggleFileSearch,
    crSetFilesQuery, crSetColumnFilter, crEditItem, crCancelItemEdit, crSaveItem, crDeleteItem, crExportItems, crDeleteParam,
});
