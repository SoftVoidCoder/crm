let ws;

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function nl2brSafe(value) {
    return escapeHtml(value).replace(/\n/g, '<br>');
}

function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host}/ws`);

    ws.onmessage = async (event) => {
        if (!currentUser || currentUser.status !== 'approved') return;
        const data = JSON.parse(event.data);

        if (data.type === 'projects') {
            await loadProjects();
            if (document.getElementById('dashboardView') && document.getElementById('dashboardView').style.display === 'block') {
                if (typeof renderDashboard === 'function') renderDashboard();
            } else if (document.getElementById('projectView') && document.getElementById('projectView').style.display === 'block') {
                if (typeof updateChecklistUI === 'function') updateChecklistUI();
                if (typeof renderChat === 'function') renderChat();
                if (typeof renderFiles === 'function') renderFiles();
                if (typeof renderProjectSmartTools === 'function') renderProjectSmartTools();
            }
            if (typeof renderNotifications === 'function') renderNotifications();
        } else if (data.type === 'tasks') {
            await loadTasks();
            if (document.getElementById('tasksView') && document.getElementById('tasksView').style.display === 'block' && typeof renderTasks === 'function') renderTasks();
            if (document.getElementById('kpiView') && document.getElementById('kpiView').style.display === 'block' && typeof renderKPI === 'function') renderKPI();
        } else if (data.type === 'chats') {
            if (typeof loadGlobalChats === 'function') await loadGlobalChats();
            const messView = document.getElementById('messengerView');
            if (messView && messView.style.display === 'block') {
                if (typeof currentGlobalChatId !== 'undefined' && currentGlobalChatId !== null) {
                    if (typeof loadGlobalMessages === 'function') loadGlobalMessages(currentGlobalChatId, false);
                } else if (typeof renderGlobalChats === 'function') {
                    renderGlobalChats();
                }
            }
        } else if (data.type === 'feed') {
            const messView = document.getElementById('messengerView');
            if (messView && messView.style.display === 'block' && typeof loadCompanyFeed === 'function') {
                await loadCompanyFeed();
            }
        } else if (data.type === 'documents') {
            await loadDocuments();
            if (document.getElementById('documentsView') && document.getElementById('documentsView').style.display === 'block' && typeof renderDocuments === 'function') renderDocuments();
        } else if (data.type === 'approvals') {
            await loadApprovals();
            if (document.getElementById('approvalsView') && document.getElementById('approvalsView').style.display === 'block' && typeof renderApprovals === 'function') renderApprovals();
        } else if (data.type === 'meetings') {
            await loadMeetings();
            if (document.getElementById('meetingsView') && document.getElementById('meetingsView').style.display === 'block' && typeof renderMeetings === 'function') renderMeetings();
        } else if (data.type === 'knowledge') {
            await loadKnowledge();
            if (document.getElementById('knowledgeView') && document.getElementById('knowledgeView').style.display === 'block' && typeof renderKnowledge === 'function') renderKnowledge();
        } else if (data.type === 'claims') {
            await loadClaims();
            if (document.getElementById('claimsView') && document.getElementById('claimsView').style.display === 'block' && typeof renderClaims === 'function' && currentLegalTab === 'claims') renderClaims();
        } else if (data.type === 'court_cases') {
            await loadCourtCases();
            if (document.getElementById('claimsView') && document.getElementById('claimsView').style.display === 'block' && typeof renderCourts === 'function' && currentLegalTab === 'courts') renderCourts();
        } else if (data.type === 'notifications') {
            await loadNotifications();
            if (typeof renderNotifications === 'function') renderNotifications();
        }
    };

    ws.onclose = () => {
        setTimeout(connectWebSocket, 5000);
    };
}

async function login() {
    const email = document.getElementById('loginEmail').value.trim();
    const password = document.getElementById('loginPassword').value;
    const otpField = document.getElementById('loginOtpCode');
    const otpWrap = document.getElementById('loginOtpWrap');
    const otpHint = document.getElementById('loginOtpHint');
    const errorBox = document.getElementById('loginError');
    const btn = document.getElementById('loginButton');
    if (btn && btn.disabled) return;
    if (errorBox) errorBox.innerText = '';
    if (!email || !password) {
        if (errorBox) errorBox.innerText = 'Введите логин или почту и пароль.';
        return;
    }
    if (btn) { btn.disabled = true; btn.innerText = 'Входим...'; }
    const res = await apiCall('/login', 'POST', { email, password, otp_code: otpField?.value || '' });
    if (!res || res.error) {
        if (btn) { btn.disabled = false; btn.innerText = 'Войти'; }
        const message = res?.message || res?.error || 'Не удалось войти. Попробуйте ещё раз.';
        if (errorBox) errorBox.innerText = message;
        if (res?.two_factor_required) {
            if (otpWrap) otpWrap.style.display = 'block';
            if (otpHint) otpHint.style.display = 'block';
            otpField?.focus();
        }
        return;
    }
    currentUser = res;
    const hash = /^#cr=\d+$/.test(location.hash) ? location.hash : '';
    if (currentUser.status === 'approved') {
        window.location.href = '/app' + hash;
        return;
    }
    if (btn) { btn.disabled = false; btn.innerText = 'Войти'; }
    document.getElementById('loginFormCard').style.display = 'none';
    document.getElementById('pendingCard').style.display = 'block';
}

document.addEventListener('DOMContentLoaded', () => {
    updateCommandPaletteShortcutHints();
    const loginEmail = document.getElementById('loginEmail');
    const loginPassword = document.getElementById('loginPassword');
    const loginOtpCode = document.getElementById('loginOtpCode');
    const loginError = document.getElementById('loginError');
    if (loginEmail) {
        loginEmail.focus();
    }
    [loginEmail, loginPassword, loginOtpCode].forEach(field => {
        if (!field) return;
        field.addEventListener('keydown', event => {
            if (event.key === 'Enter') {
                event.preventDefault();
                login();
            }
        });
        field.addEventListener('input', () => {
            if (loginError) loginError.innerText = '';
        });
    });
});

async function register() {
    const name = document.getElementById('regName').value.trim();
    const email = document.getElementById('regEmail').value.trim();
    const pass = document.getElementById('regPassword').value;
    const department = (document.getElementById('regDepartment')?.value || '').trim();
    const position = (document.getElementById('regPosition')?.value || '').trim();
    const errDiv = document.getElementById('regError');
    const btn = document.querySelector('#registerFormCard button');
    if (!name || !email || !pass) {
        errDiv.innerText = "Заполните ФИО, корпоративную почту и пароль от неё.";
        return;
    }
    if (name.split(/\s+/).filter(Boolean).length < 2) {
        errDiv.innerText = "Укажите ФИО полностью: фамилию и имя.";
        return;
    }
    if (btn) {
        btn.innerText = "Проверяем почту...";
        btn.disabled = true;
    }
    const res = await apiCall('/register', 'POST', { email, password: pass, name, department, position });
    if (!res || res.error) {
        errDiv.innerText = (res && res.error) ? res.error : "Ошибка сервера";
        if (btn) {
            btn.innerText = "Отправить заявку";
            btn.disabled = false;
        }
        return;
    }
    currentUser = null;
    customAlert("Заявка отправлена!\nПочта проверена и подключена. Когда руководитель одобрит доступ, придёт письмо — входите корпоративной почтой и её паролем.").then(() => {
        window.location.href = '/static/login.html';
    });
}

async function recoverPassword() {
    const email = document.getElementById('recEmail').value;
    if (!email) return;
    await apiCall('/recover', 'POST', { email });
    customAlert("Письмо для восстановления отправлено.");
    const recF = document.getElementById('recoverFormCard');
    if (recF) recF.style.display = 'none';
    const logF = document.getElementById('loginFormCard');
    if (logF) logF.style.display = 'block';
}

async function logout() {
    await apiCall('/logout', 'POST');
    currentUser = null;
    localStorage.removeItem('korda_session');
    window.location.href = '/static/login.html';
}

window.logout = logout;

function showToast(title, message, type = 'success') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const id = Date.now();
    const html = `
        <div id="toast_${id}" class="toast fade-in" style="border-left: 4px solid ${type === 'error' ? 'var(--danger)' : 'var(--primary)'}">
            <div style="font-weight:bold; font-size:13px;">${escapeHtml(title)}</div>
            <div style="font-size:12px; margin-top:4px; color:var(--secondary);">${escapeHtml(message)}</div>
        </div>
    `;
    container.insertAdjacentHTML('beforeend', html);
    setTimeout(() => {
        const el = document.getElementById(`toast_${id}`);
        if (el) el.remove();
    }, 4000);
}

function customAlert(message) {
    return new Promise(resolve => {
        const m = document.getElementById('genericModal');
        if (!m) {
            window.alert(message);
            resolve();
            return;
        }
        document.getElementById('genModalTitle').innerText = 'Уведомление';
        document.getElementById('genModalBody').innerHTML = `<p>${nl2brSafe(message)}</p>`;
        document.getElementById('genModalFooter').innerHTML = `<button class="btn-primary" id="genOk">Понятно</button>`;
        m.style.display = 'flex';
        document.getElementById('genOk').onclick = () => {
            m.style.display = 'none';
            resolve();
        };
    });
}

function customConfirm(message) {
    return new Promise(resolve => {
        const m = document.getElementById('genericModal');
        if (!m) {
            resolve(window.confirm(message));
            return;
        }
        document.getElementById('genModalTitle').innerText = 'Подтверждение';
        document.getElementById('genModalBody').innerHTML = `<p>${nl2brSafe(message)}</p>`;
        document.getElementById('genModalFooter').innerHTML = `
            <button class="btn-secondary" id="genCancel">Отмена</button>
            <button class="btn-danger" id="genConfirm">Да, выполнить</button>
        `;
        m.style.display = 'flex';
        document.getElementById('genCancel').onclick = () => {
            m.style.display = 'none';
            resolve(false);
        };
        document.getElementById('genConfirm').onclick = () => {
            m.style.display = 'none';
            resolve(true);
        };
    });
}

function customPrompt(message, defaultValue = '') {
    return new Promise(resolve => {
        const m = document.getElementById('genericModal');
        if (!m) {
            resolve(window.prompt(message, defaultValue));
            return;
        }
        document.getElementById('genModalTitle').innerText = 'Ввод данных';
        document.getElementById('genModalBody').innerHTML = `
            <label style="font-size:13px; margin-bottom:8px; display:block;">${nl2brSafe(message)}</label>
            <input type="text" id="genInput" class="auth-input" value="${escapeHtml(defaultValue)}" style="margin:0;">
        `;
        document.getElementById('genModalFooter').innerHTML = `
            <button class="btn-secondary" id="genCancel">Отмена</button>
            <button class="btn-primary" id="genSubmit">Продолжить</button>
        `;
        m.style.display = 'flex';
        const input = document.getElementById('genInput');
        input.focus();
        input.onkeypress = (e) => {
            if (e.key === 'Enter') document.getElementById('genSubmit').click();
        };
        document.getElementById('genCancel').onclick = () => {
            m.style.display = 'none';
            resolve(null);
        };
        document.getElementById('genSubmit').onclick = () => {
            m.style.display = 'none';
            resolve(input.value);
        };
    });
}

function customSelectPrompt(message, options = [], defaultValue = '') {
    return new Promise(resolve => {
        const normalizedOptions = Array.isArray(options) ? options : [];
        const m = document.getElementById('genericModal');
        if (!m) {
            const list = normalizedOptions.map((item, index) => `${index + 1}. ${item.label}`).join('\n');
            const answer = window.prompt(`${message}\n${list}`, String(Math.max(1, normalizedOptions.findIndex(item => item.value === defaultValue) + 1)));
            if (answer === null) return resolve(null);
            const selected = normalizedOptions[Number(answer) - 1];
            return resolve(selected ? selected.value : defaultValue);
        }

        document.getElementById('genModalTitle').innerText = 'Выбор статуса';
        document.getElementById('genModalBody').innerHTML = `
            <label for="genSelect" style="font-size:13px; margin-bottom:8px; display:block;">${nl2brSafe(message)}</label>
            <select id="genSelect" class="auth-input" style="margin:0;">
                ${normalizedOptions.map(item => `<option value="${escapeHtml(item.value)}"${item.value === defaultValue ? ' selected' : ''}>${escapeHtml(item.label)}</option>`).join('')}
            </select>
        `;
        document.getElementById('genModalFooter').innerHTML = `
            <button class="btn-secondary" id="genCancel">Отмена</button>
            <button class="btn-primary" id="genSubmit">Сохранить</button>
        `;
        m.style.display = 'flex';
        const select = document.getElementById('genSelect');
        select.focus();
        select.onkeypress = event => {
            if (event.key === 'Enter') document.getElementById('genSubmit').click();
        };
        document.getElementById('genCancel').onclick = () => {
            m.style.display = 'none';
            resolve(null);
        };
        document.getElementById('genSubmit').onclick = () => {
            m.style.display = 'none';
            resolve(select.value);
        };
    });
}

function entityCardBadge(status) {
    const raw = String(status || '').toLowerCase();
    if (['green', 'success', 'synced', 'paid', 'done', 'completed', 'signed', 'posted'].includes(raw)) return 'status-completed';
    if (['red', 'failed', 'error', 'overdue', 'rejected', 'blocked'].includes(raw)) return 'status-overdue';
    return 'status-active';
}

function entityCardTime(ts) {
    const value = Number(ts || 0);
    return value ? new Date(value * 1000).toLocaleString('ru-RU') : '';
}

function renderEntityCardList(items, emptyText, renderer) {
    if (!Array.isArray(items) || !items.length) return `<div class="empty-state" style="text-align:left;">${escapeHtml(emptyText)}</div>`;
    return `<div class="audit-log-list">${items.map(renderer).join('')}</div>`;
}

function productionCardStageLabel(value) {
    return ({ queue: 'Очередь', in_work: 'В работе', in_progress: 'В работе', otk: 'Проверка ОТК', done: 'Готово' })[String(value || '')] || 'Не указан';
}

function productionCardPriorityLabel(value) {
    return ({ normal: 'Обычный', high: 'Высокий', critical: 'Критичный' })[String(value || '')] || 'Обычный';
}

function productionCardOperationStatus(value) {
    return ({ planned: 'Запланировано', in_progress: 'В работе', otk: 'ОТК', done: 'Готово' })[String(value || '')] || 'Запланировано';
}

function productionCardValue(value, fallback = 'Не указано') {
    const text = String(value ?? '').trim();
    return escapeHtml(text || fallback);
}

async function openProductionLinkedDocument(documentId) {
    const id = Number(documentId || 0);
    if (!id) return;
    const cached = window.productionCardDocumentCache?.[id] || {};
    const fileUrl = String(cached.file_url || '').trim();
    if (fileUrl) {
        window.open(fileUrl, '_blank', 'noopener');
        return;
    }
    closeGenericModal();
    if (typeof openOmniSearchResult === 'function') {
        await openOmniSearchResult('document', id, 'documents');
        return;
    }
    if (typeof navigateTo === 'function') navigateTo('documents');
}

function closeGenericModal() {
    const modal = document.getElementById('genericModal');
    if (modal) modal.style.display = 'none';
}

function renderProductionEntityCard(card) {
    const record = card.record || {};
    const orderId = Number(card.entity_id || record.id || 0);
    const operations = typeof productionOperationsDB !== 'undefined'
        ? (productionOperationsDB || []).filter(item => Number(item.order_id || 0) === orderId)
        : [];
    const materials = typeof productionBomDB !== 'undefined'
        ? (productionBomDB || []).filter(item => Number(item.order_id || 0) === orderId)
        : [];
    const project = typeof projectsDB !== 'undefined'
        ? (projectsDB || []).find(item => Number(item.id || 0) === Number(record.project_id || 0))
        : null;
    const client = typeof clientsDB !== 'undefined'
        ? (clientsDB || []).find(item => Number(item.id || 0) === Number(record.client_id || 0))
        : null;
    const stage = productionCardStageLabel(record.stage);
    const progress = Math.max(0, Math.min(100, Number(record.progress || 0)));
    const quantity = Number(record.planned_qty || record.planned_qty_total || Math.max(0, ...operations.map(item => Number(item.planned_qty || 0))));
    const produced = Number(record.produced_qty || record.produced_qty_total || Math.max(0, ...operations.map(item => Number(item.completed_qty || 0))));
    const documents = Array.isArray(card.documents) ? card.documents : [];
    const files = Array.isArray(card.files) ? card.files : [];
    const currentFiles = new Map();
    files.forEach(file => {
        const documentId = Number(file.document_id || 0);
        if (!currentFiles.has(documentId) || Number(file.is_current || 0) === 1) currentFiles.set(documentId, file);
    });
    window.productionCardDocumentCache = window.productionCardDocumentCache || {};
    documents.forEach(document => {
        const documentId = Number(document.id || 0);
        const file = currentFiles.get(documentId);
        window.productionCardDocumentCache[documentId] = {
            ...document,
            file_url: String(file?.file_url || document.file_url || '').trim(),
        };
    });

    return `
        <div class="production-entity-card">
            <div class="production-card-metrics">
                <div><span>Текущий этап</span><strong>${escapeHtml(stage)}</strong></div>
                <div><span>Готовность</span><strong>${progress}%</strong></div>
                <div><span>Срок</span><strong>${productionCardValue(record.planned_finish, 'Не указан')}</strong></div>
                <div><span>Ответственный</span><strong>${productionCardValue(record.responsible)}</strong></div>
            </div>

            <section class="production-card-section">
                <div class="production-card-section__head">
                    <div><h4>Карточка заказа</h4><p>Заполненные данные по этому заказу. Пустые пункты можно добавить позже.</p></div>
                    <span class="status-badge ${entityCardBadge(record.stage)}">${escapeHtml(stage)}</span>
                </div>
                <dl class="production-card-details">
                    <div><dt>Заказ</dt><dd>${productionCardValue(record.order_name)}</dd></div>
                    <div><dt>Проект</dt><dd>${productionCardValue(project?.contract || project?.name, 'Без проекта')}</dd></div>
                    <div><dt>Клиент</dt><dd>${productionCardValue(record.client_name || record.client_display_name || client?.name, 'Не указан')}</dd></div>
                    <div><dt>Количество</dt><dd>${quantity ? `${quantity.toLocaleString('ru-RU')} шт.` : 'Не указано'}${produced ? ` · готово ${produced.toLocaleString('ru-RU')}` : ''}</dd></div>
                    <div><dt>Приоритет</dt><dd>${escapeHtml(productionCardPriorityLabel(record.priority))}</dd></div>
                    <div><dt>Маршрут / техкарта</dt><dd>${productionCardValue(record.route_name, 'Не нужен или не указан')}</dd></div>
                </dl>
                ${record.comment ? `<div class="production-card-note"><span>Комментарий</span><p>${escapeHtml(record.comment)}</p></div>` : ''}
            </section>

            <div class="production-card-grid">
                <section class="production-card-section">
                    <div class="production-card-section__head"><div><h4>Операции</h4><p>Шаги работы, если они нужны этому заказу.</p></div><strong>${operations.length}</strong></div>
                    ${operations.length ? `<div class="production-card-list">${operations.slice(0, 6).map(item => `
                        <div><span>${Number(item.sequence_no || 0)}. ${productionCardValue(item.operation_name)}</span><small>${productionCardValue(item.work_center, 'Участок не указан')} · ${escapeHtml(productionCardOperationStatus(item.status))}</small></div>
                    `).join('')}</div>` : '<div class="production-card-empty">Операции не нужны или ещё не заполнены.</div>'}
                </section>
                <section class="production-card-section">
                    <div class="production-card-section__head"><div><h4>Материалы</h4><p>Спецификация, если заказ требует материалов.</p></div><strong>${materials.length}</strong></div>
                    ${materials.length ? `<div class="production-card-list">${materials.slice(0, 6).map(item => `
                        <div><span>${productionCardValue(item.item_name || item.article)}</span><small>${Number(item.planned_qty || 0).toLocaleString('ru-RU')} ${productionCardValue(item.unit, 'шт')} · ${productionCardValue(item.warehouse, 'склад не указан')}</small></div>
                    `).join('')}</div>` : '<div class="production-card-empty">Материалы не нужны или ещё не заполнены.</div>'}
                </section>
            </div>

            <section class="production-card-section">
                <div class="production-card-section__head"><div><h4>Документы КБ</h4><p>Чертежи, техническое задание и спецификации.</p></div><strong>${documents.length}</strong></div>
                ${documents.length ? `<div class="production-card-list">${documents.slice(0, 8).map(item => `
                    <div class="production-card-document">
                        <div>
                            <span>${productionCardValue(item.number || `Документ #${item.id}`)}</span>
                            <small>${productionCardValue(item.subject || item.correspondent)}</small>
                        </div>
                        <button class="btn-secondary btn-compact" type="button" onclick="openProductionLinkedDocument(${Number(item.id || 0)})">Открыть</button>
                    </div>
                `).join('')}</div>` : '<div class="production-card-empty">Документы к заказу пока не прикреплены.</div>'}
            </section>
        </div>
    `;
}

async function openEntityCard(entityType, entityId) {
    const m = document.getElementById('genericModal');
    if (!m) return;
    m.querySelector('.modal-card')?.classList.remove('supply-record-modal');
    document.getElementById('genModalTitle').innerText = 'Карточка объекта';
    document.getElementById('genModalBody').innerHTML = '<div class="empty-state">Загружаю карточку...</div>';
    document.getElementById('genModalFooter').innerHTML = '<button class="btn-secondary" id="genClose">Закрыть</button>';
    document.getElementById('genClose').onclick = () => { m.style.display = 'none'; };
    m.style.display = 'flex';
    const card = await apiCall(`/entity_cards/${encodeURIComponent(entityType)}/${encodeURIComponent(entityId)}`);
    if (!card || card.error) {
        document.getElementById('genModalBody').innerHTML = `<div class="empty-state">${escapeHtml(card?.message || card?.error || 'Карточка не найдена')}</div>`;
        return;
    }
    const integration = card.integration || {};
    const record = card.record || {};
    const favorite = card.favorite || {};
    const watch = card.watch || {};
    document.getElementById('genModalTitle').innerText = card.title || `Объект #${card.entity_id}`;
    if (card.entity_type === 'production_order') {
        document.getElementById('genModalBody').innerHTML = renderProductionEntityCard(card);
        document.getElementById('genModalFooter').innerHTML = `
            <button class="btn-primary" onclick="openProductionOrderEditor(${Number(card.entity_id || 0)})">Редактировать заказ</button>
            <button class="btn-secondary" id="genClose">Закрыть</button>
        `;
        document.getElementById('genClose').onclick = closeGenericModal;
        return;
    }
    document.getElementById('genModalBody').innerHTML = `
        <div class="metrics-grid" style="margin-bottom:14px;">
            <div class="metric-card"><div class="metric-title">Статус</div><div class="metric-value" style="font-size:22px;">${escapeHtml(card.state || '—')}</div></div>
            <div class="metric-card"><div class="metric-title">1C / обмен</div><div class="metric-value" style="font-size:22px;">${escapeHtml(integration.state || 'draft')}</div></div>
            <div class="metric-card"><div class="metric-title">Избранное</div><div class="metric-value" style="font-size:22px;">${favorite.id ? 'Да' : 'Нет'}</div></div>
            <div class="metric-card"><div class="metric-title">Наблюдение</div><div class="metric-value" style="font-size:22px;">${watch.id ? 'Да' : 'Нет'}</div></div>
        </div>
        <div class="system-ops-grid">
            <div class="surface-card surface-card--soft surface-card--padded">
                <h4 class="section-title" style="font-size:16px;">Сводка</h4>
                <div class="client360-list" style="margin-top:12px;">
                    <div class="client360-item"><div><div class="client360-item-title">${escapeHtml(card.entity_type)} #${escapeHtml(card.entity_id)}</div><div class="client360-item-meta">${escapeHtml(card.module || '')}</div></div><span class="status-badge ${entityCardBadge(card.state)}">${escapeHtml(card.state || '—')}</span></div>
                    <div class="client360-item"><div><div class="client360-item-title">Внешний ID</div><div class="client360-item-meta">${escapeHtml(integration.external_id || 'не присвоен')}</div></div><span class="status-badge ${entityCardBadge(integration.state)}">${escapeHtml(integration.state || 'draft')}</span></div>
                    ${integration.last_error ? `<div class="client360-item"><div><div class="client360-item-title">Ошибка обмена</div><div class="client360-item-meta">${escapeHtml(integration.last_error)}</div></div><span class="status-badge status-overdue">Ошибка</span></div>` : ''}
                </div>
            </div>
            <div class="surface-card surface-card--soft surface-card--padded">
                <h4 class="section-title" style="font-size:16px;">Комментарии</h4>
                ${renderEntityCardList(card.comments, 'Комментариев в карточке пока нет.', item => `
                    <div class="audit-log-item"><div class="audit-log-main"><div class="audit-log-title">${escapeHtml(item.text || '')}</div><div class="audit-log-meta">${escapeHtml(item.source || '')}</div></div><div class="audit-log-time">${entityCardTime(item.created_at)}</div></div>
                `)}
            </div>
        </div>
        <div class="system-ops-grid" style="margin-top:14px;">
            <div class="surface-card surface-card--soft surface-card--padded">
                <h4 class="section-title" style="font-size:16px;">Файлы и документы</h4>
                ${renderEntityCardList(card.documents, 'Связанных документов пока нет.', item => `
                    <div class="audit-log-item"><div class="audit-log-main"><div class="audit-log-title">${escapeHtml(item.number || `Документ #${item.id}`)}</div><div class="audit-log-meta">${escapeHtml(item.subject || item.correspondent || '')}</div></div><span class="status-badge ${entityCardBadge(item.status)}">${escapeHtml(item.status || '')}</span></div>
                `)}
            </div>
            <div class="surface-card surface-card--soft surface-card--padded">
                <h4 class="section-title" style="font-size:16px;">Связи</h4>
                ${renderEntityCardList(card.links, 'Связей с процессами пока нет.', item => `
                    <div class="audit-log-item"><div class="audit-log-main"><div class="audit-log-title">${escapeHtml(item.source_type)} #${escapeHtml(item.source_id)} → ${escapeHtml(item.target_type)} #${escapeHtml(item.target_id)}</div><div class="audit-log-meta">${escapeHtml(item.relation_type || 'related')}</div></div><div class="audit-log-time">${entityCardTime(item.created_at)}</div></div>
                `)}
            </div>
        </div>
        <div class="surface-card surface-card--soft surface-card--padded" style="margin-top:14px;">
            <h4 class="section-title" style="font-size:16px;">История</h4>
            ${renderEntityCardList(card.audit, 'Истории изменений пока нет.', item => `
                <div class="audit-log-item"><div class="audit-log-main"><div class="audit-log-title">${escapeHtml(item.action || 'Событие')}</div><div class="audit-log-meta">${escapeHtml(item.actor_name || item.actor_email || '')}</div></div><div class="audit-log-time">${entityCardTime(item.created_at)}</div></div>
            `)}
        </div>
    `;
    document.getElementById('genModalFooter').innerHTML = `
        ${record.project_id ? `<button class="btn-secondary" onclick="if(typeof openProject === 'function') openProject(${Number(record.project_id)})">Открыть проект</button>` : ''}
        <button class="btn-secondary" id="genClose">Закрыть</button>
    `;
    document.getElementById('genClose').onclick = () => { m.style.display = 'none'; };
}

window.openEntityCard = openEntityCard;
window.closeGenericModal = closeGenericModal;
window.openProductionLinkedDocument = openProductionLinkedDocument;

const formDraftRegistry = {};
const formDraftServerTimers = {};

function formDraftUserKey(key) {
    const email = currentUser?.email || 'anonymous';
    return `korda_form_draft_${email}_${key}`;
}

function formDraftUpdatedAtMs(draft) {
    const value = Number(draft?.updated_at || 0);
    if (!value) return 0;
    return value < 10000000000 ? value * 1000 : value;
}

function formDraftFieldValue(el) {
    if (!el) return '';
    if (el.type === 'checkbox') return !!el.checked;
    return el.value ?? '';
}

function setFormDraftFieldValue(el, value) {
    if (!el) return;
    if (el.type === 'checkbox') el.checked = !!value;
    else el.value = value ?? '';
}

function formDraftCollect(fieldIds) {
    const values = {};
    (fieldIds || []).forEach(id => {
        const el = document.getElementById(id);
        if (el) values[id] = formDraftFieldValue(el);
    });
    return values;
}

function formDraftHasContent(values) {
    return Object.values(values || {}).some(value => {
        if (typeof value === 'boolean') return value;
        return String(value ?? '').trim() !== '';
    });
}

function renderFormDraftHint(key, message = '') {
    const config = formDraftRegistry[key];
    if (!config || !config.formId) return;
    const form = document.getElementById(config.formId);
    if (!form) return;
    const hintId = `formDraftHint_${key}`;
    let hint = document.getElementById(hintId);
    if (!hint) {
        hint = document.createElement('div');
        hint.id = hintId;
        hint.className = 'form-draft-hint';
        form.parentElement?.insertBefore(hint, form);
    }
    const saved = readFormDraft(key);
    const timeMs = formDraftUpdatedAtMs(saved);
    const timeLabel = timeMs ? new Date(timeMs).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : '';
    hint.innerHTML = `
        <span>${escapeHtml(message || (saved ? `Автосохранено в браузере и на сервере${timeLabel ? ` в ${timeLabel}` : ''}` : 'Автосохранение включено: браузер + сервер'))}</span>
        ${saved ? `<button type="button" class="btn-secondary btn-xs" onclick="clearFormDraft('${escapeHtml(key)}', true)">Очистить</button>` : ''}
    `;
}

function readFormDraft(key) {
    try {
        const raw = localStorage.getItem(formDraftUserKey(key));
        return raw ? JSON.parse(raw) : null;
    } catch (error) {
        return null;
    }
}

function saveFormDraft(key) {
    const config = formDraftRegistry[key];
    if (!config || (typeof config.shouldSave === 'function' && !config.shouldSave())) return;
    const values = formDraftCollect(config.fieldIds);
    if (!formDraftHasContent(values)) {
        localStorage.removeItem(formDraftUserKey(key));
        deleteServerFormDraft(key);
        renderFormDraftHint(key, 'Автосохранение включено');
        return;
    }
    const draft = { values, updated_at: Date.now() };
    localStorage.setItem(formDraftUserKey(key), JSON.stringify(draft));
    scheduleServerFormDraftSave(key, draft);
    renderFormDraftHint(key);
}

function restoreFormDraft(key) {
    const config = formDraftRegistry[key];
    if (!config || (typeof config.shouldRestore === 'function' && !config.shouldRestore())) return false;
    const draft = readFormDraft(key);
    if (!draft || !draft.values) {
        renderFormDraftHint(key, 'Автосохранение включено');
        return false;
    }
    Object.entries(draft.values).forEach(([id, value]) => setFormDraftFieldValue(document.getElementById(id), value));
    if (typeof config.afterRestore === 'function') config.afterRestore(draft.values);
    renderFormDraftHint(key, 'Восстановлен незавершённый ввод');
    return true;
}

function formDraftServerPayload(key, draft) {
    const config = formDraftRegistry[key] || {};
    return {
        draft_key: key,
        entity_type: config.entityType || key,
        entity_id: config.entityId || '',
        title: config.title || config.formTitle || key,
        source_view: config.sourceView || (typeof currentView !== 'undefined' ? currentView : ''),
        payload: {
            values: draft?.values || {},
            client_updated_at: formDraftUpdatedAtMs(draft) || Date.now(),
        },
    };
}

function scheduleServerFormDraftSave(key, draft) {
    if (!key || typeof apiCall !== 'function' || !currentUser?.email) return;
    clearTimeout(formDraftServerTimers[key]);
    formDraftServerTimers[key] = setTimeout(async () => {
        const result = await apiCall('/workbench/form_drafts', 'POST', formDraftServerPayload(key, draft));
        if (result?.error) {
            renderFormDraftHint(key, 'Сохранено в браузере. Серверный черновик пока недоступен');
            return;
        }
        renderFormDraftHint(key);
    }, 800);
}

async function deleteServerFormDraft(key) {
    if (!key || typeof apiCall !== 'function' || !currentUser?.email) return;
    clearTimeout(formDraftServerTimers[key]);
    try {
        await apiCall(`/workbench/form_drafts/${encodeURIComponent(key)}`, 'DELETE');
    } catch (error) {
        console.warn('Failed to clear server draft', error);
    }
}

async function restoreServerFormDraft(key) {
    const config = formDraftRegistry[key];
    if (!config || typeof apiCall !== 'function' || !currentUser?.email) return false;
    if (typeof config.shouldRestore === 'function' && !config.shouldRestore()) return false;
    const result = await apiCall(`/workbench/form_drafts/${encodeURIComponent(key)}`);
    if (result?.error || !result?.draft) return false;
    const serverPayload = result.draft.payload || {};
    const values = serverPayload.values || {};
    if (!formDraftHasContent(values)) return false;
    const serverDraft = {
        values,
        updated_at: Number(result.draft.updated_at || 0) * 1000 || Number(serverPayload.client_updated_at || 0) || Date.now(),
    };
    const localDraft = readFormDraft(key);
    if (localDraft && formDraftUpdatedAtMs(localDraft) > formDraftUpdatedAtMs(serverDraft)) return false;
    localStorage.setItem(formDraftUserKey(key), JSON.stringify(serverDraft));
    return restoreFormDraft(key);
}

window.bindFormDraftAutosave = function(key, config = {}) {
    if (!key || !config.formId || !Array.isArray(config.fieldIds)) return;
    formDraftRegistry[key] = { ...config };
    const form = document.getElementById(config.formId);
    if (!form) return;
    if (typeof bindUnifiedFieldValidation === 'function') bindUnifiedFieldValidation(form);
    config.fieldIds.forEach(id => {
        const el = document.getElementById(id);
        if (!el || el.dataset.formDraftBound === key) return;
        el.dataset.formDraftBound = key;
        const handler = () => saveFormDraft(key);
        el.addEventListener('input', handler);
        el.addEventListener('change', handler);
    });
    restoreFormDraft(key);
    restoreServerFormDraft(key).catch(error => console.warn('Failed to restore server draft', error));
};

window.clearFormDraft = function(key, notify = false) {
    if (!key) return;
    localStorage.removeItem(formDraftUserKey(key));
    deleteServerFormDraft(key);
    renderFormDraftHint(key, notify ? 'Сохранённый ввод очищен' : 'Автосохранение включено');
};

let omniSearchSeq = 0;
let omniSearchResults = [];
let omniSearchSelectedIndex = -1;
let commandPaletteResults = [];
let commandPaletteSelectedIndex = 0;
let commandPaletteSeq = 0;

function isMacShortcutPlatform() {
    if (typeof resolveWorkspaceShortcutPlatform === 'function') {
        const config = typeof loadWorkspaceConfig === 'function' ? loadWorkspaceConfig() : {};
        return resolveWorkspaceShortcutPlatform(config?.platformPreference) === 'mac';
    }
    return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || '');
}

function currentShortcutPlatform() {
    return isMacShortcutPlatform() ? 'mac' : 'windows';
}

function getShortcutConfig(actionKey) {
    if (typeof getWorkspaceShortcutConfig === 'function') {
        return getWorkspaceShortcutConfig(actionKey);
    }
    return actionKey === 'globalSearch'
        ? { ctrl: !isMacShortcutPlatform(), meta: isMacShortcutPlatform(), alt: false, shift: true, key: 'f' }
        : { ctrl: !isMacShortcutPlatform(), meta: isMacShortcutPlatform(), alt: false, shift: false, key: 'k' };
}

function shortcutLabel(actionKey) {
    const shortcut = getShortcutConfig(actionKey);
    if (typeof formatWorkspaceShortcutLabel === 'function') {
        return formatWorkspaceShortcutLabel(shortcut, currentShortcutPlatform());
    }
    return `${shortcut.ctrl ? 'Ctrl + ' : shortcut.meta ? '⌘ + ' : ''}${String(shortcut.key || '').toUpperCase()}`;
}

function shortcutLabelBadges(actionKey) {
    const shortcut = getShortcutConfig(actionKey);
    const parts = typeof shortcutLabelParts === 'function'
        ? shortcutLabelParts(shortcut, currentShortcutPlatform())
        : shortcutLabel(actionKey).split(' + ');
    return parts.map(key => `<span class="command-palette-kbd">${escapeHtml(key)}</span>`).join('');
}

function searchQueryVariants(query) {
    const raw = String(query || '').trim().toLowerCase();
    if (!raw) return [];
    const variants = new Set([raw]);
    const latinToCyr = {
        q: 'й', w: 'ц', e: 'у', r: 'к', t: 'е', y: 'н', u: 'г', i: 'ш', o: 'щ', p: 'з',
        '[': 'х', ']': 'ъ', a: 'ф', s: 'ы', d: 'в', f: 'а', g: 'п', h: 'р', j: 'о', k: 'л',
        l: 'д', ';': 'ж', "'": 'э', z: 'я', x: 'ч', c: 'с', v: 'м', b: 'и', n: 'т', m: 'ь',
        ',': 'б', '.': 'ю', '`': 'ё',
    };
    const cyrToLatin = Object.fromEntries(Object.entries(latinToCyr).map(([latin, cyr]) => [cyr, latin]));
    const convert = (text, map) => text.split('').map(ch => map[ch] || ch).join('');
    variants.add(convert(raw, latinToCyr));
    variants.add(convert(raw, cyrToLatin));
    return Array.from(variants).filter(Boolean);
}

function matchesSearchNeedle(values, query) {
    const variants = searchQueryVariants(query);
    if (!variants.length) return false;
    const fields = (Array.isArray(values) ? values : [values])
        .map(value => String(value || '').toLowerCase())
        .filter(Boolean);
    const haystack = fields.join(' ');
    const compactHaystack = normalizeSearchComparable(haystack);
    return variants.some(needle => {
        if (!needle) return false;
        if (haystack.includes(needle)) return true;
        const compactNeedle = normalizeSearchComparable(needle);
        if (compactNeedle && compactHaystack.includes(compactNeedle)) return true;
        const tokens = needle.split(/\s+/).map(token => token.trim()).filter(Boolean);
        if (!tokens.length) return false;
        return tokens.every(token => {
            const compactToken = normalizeSearchComparable(token);
            return haystack.includes(token) || (compactToken && compactHaystack.includes(compactToken));
        });
    });
}

function normalizeSearchComparable(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[\s\-–—_/\\.,:;()[\]{}"'`]+/g, '')
        .trim();
}

function searchMatchScore(values, query) {
    const variants = searchQueryVariants(query);
    if (!variants.length) return -1;
    const fields = (Array.isArray(values) ? values : [values]).map(value => String(value || '').toLowerCase().trim());
    let best = -1;
    fields.forEach((field, fieldIndex) => {
        if (!field) return;
        const compactField = normalizeSearchComparable(field);
        variants.forEach((needle, needleIndex) => {
            if (!needle) return;
            const compactNeedle = normalizeSearchComparable(needle);
            let score = -1;
            if (field === needle || (compactNeedle && compactField === compactNeedle)) {
                score = 860;
            } else if (field.startsWith(needle)) {
                score = 690;
            } else {
                const wordIndex = field.indexOf(` ${needle}`);
                if (wordIndex >= 0) {
                    score = 620 - Math.min(wordIndex, 80);
                } else {
                    const index = field.indexOf(needle);
                    if (index >= 0) score = 520 - Math.min(index, 120);
                }
            }
            if (score < 0 && compactNeedle && compactField.includes(compactNeedle)) {
                score = 560;
            }
            if (score < 0) {
                const tokens = needle.split(/\s+/).map(token => token.trim()).filter(Boolean);
                if (tokens.length > 1) {
                    const matchedTokens = tokens.filter(token => {
                        const compactToken = normalizeSearchComparable(token);
                        return field.includes(token) || (compactToken && compactField.includes(compactToken));
                    }).length;
                    if (matchedTokens === tokens.length) {
                        score = 470 + Math.min(tokens.length * 18, 80);
                    } else if (matchedTokens > 0) {
                        score = 330 + matchedTokens * 22;
                    }
                }
            }
            if (score >= 0) {
                score += Math.max(0, 28 - fieldIndex * 8) - needleIndex * 3;
                best = Math.max(best, score);
            }
        });
    });
    return best;
}

function searchResultBucketKey(item = {}) {
    return [
        String(item.entityType || item.type || '').toLowerCase(),
        String(item.entityId ?? item.title ?? '').toLowerCase(),
        String(item.title || '').toLowerCase(),
    ].join('::');
}

function mergeRankedSearchResult(bucket, item, score) {
    if (!(bucket instanceof Map) || !item || score < 0) return;
    const key = searchResultBucketKey(item);
    const next = { ...item, __score: score };
    const current = bucket.get(key);
    if (!current || score > Number(current.__score || -1)) {
        bucket.set(key, next);
    }
}

function rankedSearchResults(bucket, limit = 12) {
    return Array.from((bucket instanceof Map ? bucket.values() : []))
        .sort((left, right) => {
            const scoreDiff = Number(right.__score || 0) - Number(left.__score || 0);
            if (scoreDiff !== 0) return scoreDiff;
            return String(left.title || '').localeCompare(String(right.title || ''), 'ru');
        })
        .slice(0, limit)
        .map(({ __score, ...item }) => item);
}

function setFloatingPanelVisibility(element, isVisible, displayMode = 'block') {
    if (!element) return;
    element.classList.toggle('krd-is-hidden', !isVisible);
    element.style.display = isVisible ? displayMode : 'none';
    element.setAttribute('aria-hidden', isVisible ? 'false' : 'true');
}

function keyboardEventMatchesShortcut(event, shortcut) {
    const normalizedKey = String(event.key || '').toLowerCase();
    const targetKey = String(shortcut?.key || '').toLowerCase();
    return Boolean(targetKey)
        && normalizedKey === targetKey
        && Boolean(event.ctrlKey) === Boolean(shortcut?.ctrl)
        && Boolean(event.metaKey) === Boolean(shortcut?.meta)
        && Boolean(event.altKey) === Boolean(shortcut?.alt)
        && Boolean(event.shiftKey) === Boolean(shortcut?.shift);
}

function focusGlobalSearchInput(selectText = true) {
    const input = document.getElementById('searchInput');
    if (!input) return;
    input.focus();
    if (selectText) input.select();
}

function updateCommandPaletteShortcutHints() {
    const hint = document.getElementById('commandPaletteHint');
    const paletteLabel = shortcutLabel('commandPalette');
    const searchLabel = shortcutLabel('globalSearch');
    if (hint) {
        hint.innerText = paletteLabel;
        hint.title = `Командная палитра (${paletteLabel})`;
    }
    const shortcut = document.getElementById('commandPaletteShortcut');
    if (shortcut) shortcut.innerHTML = shortcutLabelBadges('commandPalette');
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.title = `Глобальный поиск (${searchLabel})`;
}

function workspaceShortcutHandlers() {
    return {
        commandPalette: () => {
            if (typeof openCommandPalette === 'function') openCommandPalette();
        },
        globalSearch: () => {
            focusGlobalSearchInput();
            if (typeof openOmniSearchSuggestions === 'function') openOmniSearchSuggestions();
        },
        notifications: () => {
            if (typeof toggleNotifications === 'function') toggleNotifications(true, true);
        },
        newTask: () => {
            commandCreateTask();
        },
        newDocument: () => {
            commandCreateDocument({});
        },
        qrScanner: () => {
            if (typeof openScanner === 'function') openScanner();
        },
    };
}

function orderedWorkspaceShortcutActions() {
    const defs = window.WORKSPACE_SHORTCUT_DEFS || {};
    const config = typeof loadWorkspaceConfig === 'function' ? loadWorkspaceConfig() : {};
    const ordered = Array.isArray(config?.shortcutOrder) && config.shortcutOrder.length
        ? config.shortcutOrder.filter(actionKey => defs[actionKey])
        : Object.keys(defs);
    return ordered.filter(Boolean);
}

function navigationSearchCatalog() {
    const descriptions = {
        navDashboard: 'Портфель проектов и стартовый экран',
        navApprovals: 'Маршруты согласования и визы',
        navTasks: 'Поручения, сроки и контроль',
        navExecutive: 'Панель директора и сводные риски',
        navClients: 'База клиентов и карточки контрагентов',
        navProspecting: 'База развития и обработка клиентского пула',
        navBitrixImport: 'Выгрузка клиентов из Bitrix24',
        navLeads: 'Лиды и первичная воронка',
        navDeals: 'Сделки и коммерческий контур',
        navClient360: 'Контрагент 360 и клиентское досье',
        navContract360: 'Договоры 360 и карточки договоров',
        navSales: 'Счета, акты и реализация',
        navClaims: 'Претензии и суды',
        navDocuments: 'Канцелярия, реестры и СЭД',
        navEmails: 'Почта, входящие и исходящие письма',
        navMeetings: 'Совещания и календарь встреч',
        navMessenger: 'Чаты компании и проектные каналы',
        navKnowledge: 'База знаний и регламенты',
        navFinance: 'Платежи, дебиторка и финансовый календарь',
        navAccounting: 'Учёт, ЭПЛ и обмен с 1С',
        navExpenses: 'Затраты и бюджетные отклонения',
        navSupply: 'Склад, закупки и резервы',
        navProduction: 'Производственные заказы и исполнение',
        navOperations: 'Операционный центр и сводный контроль',
        navService: 'Сервис и гарантийные обращения',
        navResources: 'Ресурсы, загрузка и календари',
        navNomenclature: 'НСИ, складские позиции и остатки',
        navContacts: 'Контакты и контактные лица',
        navKpi: 'KPI и эффективность',
        navProfile: 'Личный кабинет и настройки',
    };
    const keywords = {
        navDashboard: 'главная проекты портфель рабочий стол',
        navProspecting: 'база развития prospecting обзвон клиенты',
        navMyProspecting: 'мои клиенты работа менеджера обзвон',
        navBitrixImport: 'bitrix битрикс выгрузка импорт клиенты загрузить обновить',
        navLeads: 'лиды входящие запросы crm',
        navDeals: 'сделки продажи pipeline коммерция',
        navClient360: 'контрагент 360 досье клиент',
        navContract360: 'договор договоры 360 реестр номер договора',
        navDocuments: 'канцелярия документы входящие исходящие письма реестр',
        navEmails: 'почта email imap smtp входящие исходящие',
        navFinance: 'финансы оплаты дебиторка платежи ддс',
        navAccounting: 'учет 1с интеграции эпл путевые листы',
        navSupply: 'склад закупки снабжение резервы',
        navProduction: 'производство цех заказ исполнение',
        navOperations: 'операционный центр контроль',
        navResources: 'ресурсы календарь загрузка',
        navProfile: 'профиль личный кабинет настройки горячие клавиши',
    };
    const viewById = {
        navDashboard: 'dashboard',
        navApprovals: 'approvals',
        navTasks: 'tasks',
        navExecutive: 'executive',
        navClients: 'clients',
        navProspecting: 'prospecting',
        navMyProspecting: 'myProspecting',
        navBitrixImport: 'bitrixImport',
        navLeads: 'leads',
        navDeals: 'deals',
        navClient360: 'client360',
        navContract360: 'contract360',
        navSales: 'sales',
        navClaims: 'claims',
        navDocuments: 'documents',
        navEmails: 'emails',
        navMeetings: 'meetings',
        navMessenger: 'messenger',
        navKnowledge: 'knowledge',
        navFinance: 'finance',
        navAccounting: 'accounting',
        navExpenses: 'expenses',
        navSupply: 'supply',
        navProduction: 'production',
        navOperations: 'operations',
        navService: 'service',
        navResources: 'resources',
        navNomenclature: 'nomenclature',
        navContacts: 'contacts',
        navKpi: 'kpi',
        navProfile: 'profile',
    };
    return Array.from(document.querySelectorAll('.nav-item[id]'))
        .map(item => {
            const id = String(item.id || '').trim();
            const title = String(item.textContent || '').replace(/\s+/g, ' ').trim();
            const view = viewById[id] || '';
            if (!id || !title || !view || item.style.display === 'none') return null;
            return {
                type: 'Раздел',
                icon: 'NAV',
                title,
                desc: descriptions[id] || 'Раздел системы',
                keywords: keywords[id] || '',
                view,
                action: () => { if (typeof navigateTo === 'function') navigateTo(view); },
            };
        })
        .filter(Boolean);
}

function sectionSearchMatches(query) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return [];
    return navigationSearchCatalog().filter(item => matchesSearchNeedle([item.title, item.desc, item.keywords, item.view], q));
}

function openSearchSection(view) {
    closeOmniSearchResults();
    if (typeof navigateTo === 'function') navigateTo(view);
}

function closeCommandPalette() {
    const overlay = document.getElementById('commandPaletteOverlay');
    if (!overlay) return;
    overlay.style.display = 'none';
    overlay.setAttribute('aria-hidden', 'true');
    const input = document.getElementById('commandPaletteInput');
    if (input) input.blur();
}
window.closeCommandPalette = closeCommandPalette;

function readTopbarSearchQuery(explicitQuery = null) {
    if (explicitQuery !== null && explicitQuery !== undefined) {
        return String(explicitQuery || '').trim();
    }
    const input = document.getElementById('searchInput');
    if (!input) return '';
    return String(
        input.value
        || input.getAttribute?.('value')
        || input.dataset?.query
        || ''
    ).trim();
}

function writeTopbarSearchQuery(nextQuery = '') {
    const value = String(nextQuery || '');
    const input = document.getElementById('searchInput');
    if (!input) return;
    try {
        input.value = value;
    } catch (_) {}
    try {
        input.setAttribute('value', value);
    } catch (_) {}
    if (input.dataset) input.dataset.query = value;
}

function commandPaletteRunSafely(action) {
    closeCommandPalette();
    closeOmniSearchResults();
    const result = action();
    if (result && typeof result.then === 'function') {
        result.catch(error => {
            console.error('Command palette action failed', error);
            if (typeof showToast === 'function') showToast('Команда', 'Не удалось выполнить действие', 'error');
        });
    }
}

function navigateAndRun(view, action, delay = 120) {
    if (typeof navigateTo !== 'function') return;
    navigateTo(view);
    window.setTimeout(() => {
        if (typeof action === 'function') action();
    }, delay);
}

function commandCreateDocument(preset = {}) {
    navigateAndRun('documents', () => {
        if (typeof openDocumentModalWithPreset === 'function') openDocumentModalWithPreset(preset);
        else if (typeof focusFieldById === 'function') focusFieldById('docCorrespondent');
    });
}

function commandCreateFinance(kind = 'outgoing') {
    navigateAndRun('finance', () => {
        if (typeof presetFinanceFlow === 'function') presetFinanceFlow(kind);
    }, 180);
}

function commandCreateTask() {
    navigateAndRun('tasks', () => {
        if (typeof openCreateTaskModal === 'function') openCreateTaskModal({ executor: currentUser ? currentUser.name : '' });
    }, 140);
}

function commandCreatePurchase() {
    navigateAndRun('supply', () => {
        if (typeof presetSupplyMode === 'function') presetSupplyMode('purchase');
    }, 180);
}

function commandCreateSalesDoc(type = 'invoice') {
    navigateAndRun('sales', () => {
        if (typeof presetSalesDocument === 'function') presetSalesDocument(type);
    }, 180);
}

function commandCreateProductionOrder() {
    navigateAndRun('production', () => {
        if (typeof presetProductionFlow === 'function') presetProductionFlow('order');
    }, 180);
}

const COMMAND_PALETTE_NAV_BY_ICON = Object.freeze({
    PRJ: 'navDashboard',
    DOC: 'navDocuments',
    IN: 'navDocuments',
    OUT: 'navDocuments',
    TSK: 'navTasks',
    PAY: 'navFinance',
    CASH: 'navFinance',
    BUY: 'navSupply',
    INV: 'navSales',
    MFG: 'navProduction',
    HOME: 'navDashboard',
    PIPE: 'navProspecting',
    LEAD: 'navMyProspecting',
    DEAL: 'navMyProspecting',
    INT: 'navIntegrations',
    FIN: 'navFinance',
    CLN: 'navClients',
    CTR: 'navContract360',
    MAIL: 'navEmails',
    EPL: 'navAccounting',
});

const COMMAND_PALETTE_CREATE_PERMISSION_BY_ICON = Object.freeze({
    PRJ: ['projects', 'create'],
    DOC: ['documents', 'create'],
    IN: ['documents', 'create'],
    OUT: ['documents', 'create'],
    TSK: ['tasks', 'create'],
    PAY: ['finance', 'create'],
    CASH: ['finance', 'create'],
    BUY: ['supply', 'create'],
    INV: ['sales', 'create'],
    MFG: ['production', 'create'],
});

function commandPaletteStaticCommands() {
    const commands = [
        { group: 'Создать', icon: 'PRJ', title: 'Создать проект', desc: 'Новый проект в портфеле', keywords: 'проект создать new project', action: () => { if (typeof createNewProject === 'function') createNewProject(); } },
        { group: 'Создать', icon: 'DOC', title: 'Создать документ', desc: 'Открыть карточку регистрации документа', keywords: 'документ сед входящий исходящий приказ scan', action: () => commandCreateDocument({}) },
        { group: 'Создать', icon: 'IN', title: 'Входящий документ', desc: 'Зарегистрировать входящее письмо или скан', keywords: 'входящий документ письмо скан', action: () => commandCreateDocument({ type: 'incoming' }) },
        { group: 'Создать', icon: 'OUT', title: 'Исходящий документ', desc: 'Зарегистрировать исходящий документ', keywords: 'исходящий документ', action: () => commandCreateDocument({ type: 'outgoing' }) },
        { group: 'Создать', icon: 'TSK', title: 'Поставить задачу', desc: 'Создать поручение с исполнителем и сроком', keywords: 'задача поручение task todo поставить', action: commandCreateTask },
        { group: 'Создать', icon: 'PAY', title: 'Новая оплата', desc: 'Создать исходящий платёж в финансах', keywords: 'платеж оплата финансы расход исходящий', action: () => commandCreateFinance('outgoing') },
        { group: 'Создать', icon: 'CASH', title: 'Новое поступление', desc: 'Создать входящий денежный поток', keywords: 'поступление финансы входящий дебиторка', action: () => commandCreateFinance('incoming') },
        { group: 'Создать', icon: 'BUY', title: 'Новая закупка', desc: 'Открыть форму закупки в снабжении', keywords: 'закупка поставка снабжение склад purchase', action: commandCreatePurchase },
        { group: 'Создать', icon: 'INV', title: 'Новый счёт клиенту', desc: 'Создать документ реализации', keywords: 'счет продажи реализация клиент invoice', action: () => commandCreateSalesDoc('invoice') },
        { group: 'Создать', icon: 'MFG', title: 'Производственный заказ', desc: 'Открыть форму нового заказа производства', keywords: 'производство заказ цех очередь', action: commandCreateProductionOrder },
        { group: 'Перейти', icon: 'HOME', title: 'Открыть дашборд', desc: 'Портфель и рабочий день', keywords: 'главная dashboard портфель', action: () => { if (typeof navigateTo === 'function') navigateTo('dashboard'); } },
        { group: 'Перейти', icon: 'PIPE', title: 'Открыть базу развития', desc: 'Обзвон, прогрев и клиентский пул', keywords: 'база развития prospecting обзвон клиенты', action: () => { if (typeof navigateTo === 'function') navigateTo('prospecting'); } },
        { group: 'Перейти', icon: 'LEAD', title: 'Открыть моих клиентов', desc: 'Клиенты, лиды и сделки в одном рабочем месте', keywords: 'лиды сделки клиенты входящие crm', action: () => { if (typeof navigateTo === 'function') navigateTo('myProspecting'); } },
        { group: 'Перейти', icon: 'DOC', title: 'Открыть документы', desc: 'Канцелярия и СЭД', keywords: 'документы сед сканы', action: () => { if (typeof navigateTo === 'function') navigateTo('documents'); } },
        { group: 'Перейти', icon: 'INT', title: 'Открыть интеграции', desc: 'Перенос из 1С и контроль обмена', keywords: 'интеграции 1с обмен перенос документы оплаты', action: () => { if (typeof navigateTo === 'function') navigateTo('integrations'); } },
        { group: 'Перейти', icon: 'TSK', title: 'Открыть задачи', desc: 'Поручения и контроль сроков', keywords: 'задачи поручения tasks', action: () => { if (typeof navigateTo === 'function') navigateTo('tasks'); } },
        { group: 'Перейти', icon: 'FIN', title: 'Открыть финансы', desc: 'Платёжный календарь и дебиторка', keywords: 'финансы платежи оплаты деньги', action: () => { if (typeof navigateTo === 'function') navigateTo('finance'); } },
        { group: 'Перейти', icon: 'CLN', title: 'Открыть клиентов', desc: 'Контрагенты и клиентские досье', keywords: 'клиенты контрагенты crm', action: () => { if (typeof navigateTo === 'function') navigateTo('clients'); } },
        { group: 'Перейти', icon: 'CTR', title: 'Открыть договоры 360', desc: 'Реестр и карточки договоров', keywords: 'договоры 360 реестр contract', action: () => { if (typeof navigateTo === 'function') navigateTo('contract360'); } },
        { group: 'Перейти', icon: 'BUY', title: 'Открыть склад и закупки', desc: 'Резервы, поставки, снабжение', keywords: 'склад закупки снабжение поставки', action: () => { if (typeof navigateTo === 'function') navigateTo('supply'); } },
        { group: 'Перейти', icon: 'INV', title: 'Открыть продажи', desc: 'Счета, акты, реализация', keywords: 'продажи счета акты реализация', action: () => { if (typeof navigateTo === 'function') navigateTo('sales'); } },
        { group: 'Перейти', icon: 'MFG', title: 'Открыть производство', desc: 'Очередь и операции цеха', keywords: 'производство цех заказы', action: () => { if (typeof navigateTo === 'function') navigateTo('production'); } },
        { group: 'Перейти', icon: 'MAIL', title: 'Открыть почту', desc: 'Входящие, исходящие и обработка писем', keywords: 'почта письма email', action: () => { if (typeof navigateTo === 'function') navigateTo('emails'); } },
        { group: 'Перейти', icon: 'EPL', title: 'Открыть ЭПЛ', desc: 'Путевые листы и интеграция 1С', keywords: 'эпл путевой лист accounting', action: () => { if (typeof navigateTo === 'function') navigateTo('accounting'); } },
    ];
    return commands.filter(item => {
        const navId = COMMAND_PALETTE_NAV_BY_ICON[item.icon];
        if (navId && typeof isNavAvailableForCurrentRole === 'function' && !isNavAvailableForCurrentRole(navId)) return false;
        if (item.group === 'Создать') {
            const requirement = COMMAND_PALETTE_CREATE_PERMISSION_BY_ICON[item.icon];
            if (requirement && typeof hasCurrentPermission === 'function' && !hasCurrentPermission(requirement[0], requirement[1])) return false;
        }
        return true;
    });
}

function quickSearchActionCatalog() {
    return commandPaletteStaticCommands().map(item => ({
        type: 'Команда',
        title: item.title,
        desc: item.desc,
        icon: item.icon,
        chip: item.group,
        action: item.action,
    }));
}

function runQuickSearchCommand(index) {
    const item = quickSearchActionCatalog()[Number(index || 0)];
    if (item && typeof item.action === 'function') commandPaletteRunSafely(item.action);
}

function commandPaletteEntityCommands(query) {
    const q = String(query || '').toLowerCase().trim();
    if (!q) return [];
    const bucket = new Map();
    const push = (item, values, boost = 0) => {
        const score = searchMatchScore(values, q);
        mergeRankedSearchResult(bucket, item, score >= 0 ? score + boost : score);
    };
    const projectRows = typeof projectsDB !== 'undefined' && Array.isArray(projectsDB) ? projectsDB : [];
    projectRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'PR', title: item.name || item.contract || `Проект #${item.id}`, desc: item.contract || item.client || 'Проект', chip: 'Проект', entityType: 'project', entityId: Number(item.id || 0), action: () => openProject(Number(item.id || 0)) },
            [item.name, item.contract, item.client],
            String(item.contract || '').toLowerCase() === q ? 120 : 0,
        );
    });
    const clientRows = typeof clientsDB !== 'undefined' && Array.isArray(clientsDB) ? clientsDB : [];
    clientRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'CL', title: item.name || `Клиент #${item.id}`, desc: item.inn || item.contact || 'Контрагент', chip: 'Клиент', entityType: 'client', entityId: Number(item.id || 0), action: () => openOmniSearchResult('client', Number(item.id || 0), 'clients') },
            [item.name, item.inn, item.contact],
        );
    });
    const documentRows = typeof documentsDB !== 'undefined' && Array.isArray(documentsDB) ? documentsDB : [];
    documentRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'DOC', title: item.number || `Документ #${item.id}`, desc: item.subject || item.correspondent || 'Документ', chip: 'Документ', entityType: 'document', entityId: Number(item.id || 0), action: () => openOmniSearchResult('document', Number(item.id || 0), 'documents') },
            [item.number, item.subject, item.correspondent],
        );
    });
    const taskRows = typeof tasksDB !== 'undefined' && Array.isArray(tasksDB) ? tasksDB : [];
    taskRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'TSK', title: item.title || `Задача #${item.id}`, desc: item.executor || item.deadline || 'Поручение', chip: 'Задача', entityType: 'task', entityId: Number(item.id || 0), action: () => openOmniSearchResult('task', Number(item.id || 0), 'tasks') },
            [item.title, item.executor, item.description],
        );
    });
    const leadRows = typeof crmLeadsDB !== 'undefined' && Array.isArray(crmLeadsDB) ? crmLeadsDB : [];
    leadRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'LEAD', title: item.title || `Лид #${item.id}`, desc: item.client_name || item.contact_name || item.source || 'Лид', chip: 'Лид', entityType: 'lead', entityId: Number(item.id || 0), action: () => openOmniSearchResult('lead', Number(item.id || 0), 'leads') },
            [item.title, item.client_name, item.contact_name, item.contact_email, item.contact_phone, item.next_action],
        );
    });
    const dealRows = typeof crmDealsDB !== 'undefined' && Array.isArray(crmDealsDB) ? crmDealsDB : [];
    dealRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'DEAL', title: item.title || `Сделка #${item.id}`, desc: item.contract_number || item.client_name || item.next_action || 'Сделка', chip: 'Сделка', entityType: 'deal', entityId: Number(item.id || 0), action: () => openOmniSearchResult('deal', Number(item.id || 0), 'deals') },
            [item.title, item.client_name, item.contract_number, item.next_action, item.responsible],
            String(item.contract_number || '').toLowerCase() === q ? 120 : 0,
        );
    });
    const financeRows = typeof financePaymentsDB !== 'undefined' && Array.isArray(financePaymentsDB) ? financePaymentsDB : [];
    if (financeRows.length) {
        financeRows.forEach(item => {
            push(
                { group: 'Найдено', icon: 'FIN', title: item.title || `Платёж #${item.id}`, desc: `${item.client_name || item.project_name || 'Финансы'} · ${item.amount || ''}`, chip: 'Оплата', entityType: 'finance_payment', entityId: Number(item.id || 0), action: () => openOmniSearchResult('finance_payment', Number(item.id || 0), 'finance') },
                [item.title, item.client_name, item.project_name, item.project_contract, item.comment],
            );
        });
    }
    const purchaseRows = typeof purchasesDB !== 'undefined' && Array.isArray(purchasesDB) ? purchasesDB : [];
    purchaseRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'PUR', title: item.item_name || `Закупка #${item.id}`, desc: item.supplier || item.expected_date || 'Закупка', chip: 'Закупка', entityType: 'purchase_order', entityId: Number(item.id || 0), action: () => openOmniSearchResult('purchase_order', Number(item.id || 0), 'supply') },
            [item.item_name, item.item_article, item.supplier, item.project_name, item.client_name],
        );
    });
    const productionRows = typeof productionOrdersDB !== 'undefined' && Array.isArray(productionOrdersDB) ? productionOrdersDB : [];
    productionRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'MFG', title: item.order_name || `Производственный заказ #${item.id}`, desc: item.responsible || item.stage || 'Производство', chip: 'Производство', entityType: 'production_order', entityId: Number(item.id || 0), action: () => openOmniSearchResult('production_order', Number(item.id || 0), 'production') },
            [item.order_name, item.responsible, item.project_name, item.client_name, item.route_name],
        );
    });
    const contractRows = typeof contractRegistryDB !== 'undefined' && Array.isArray(contractRegistryDB) ? contractRegistryDB : [];
    contractRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'CTR', title: item.contract_number || item.title || `Договор #${item.id}`, desc: [item.title, item.client_name].filter(Boolean).join(' · ') || 'Договор', chip: 'Договор', entityType: 'contract', entityId: Number(item.id || 0), action: () => openOmniSearchResult('contract', Number(item.id || 0), 'contract360') },
            [item.contract_number, item.title, item.client_name, item.project_name, item.manager_name, item.folder, item.category],
            String(item.contract_number || '').toLowerCase() === q ? 140 : 0,
        );
    });
    const mailRows = typeof emailsDB !== 'undefined' && Array.isArray(emailsDB) ? emailsDB : [];
    mailRows.forEach(item => {
        push(
            { group: 'Найдено', icon: 'MAIL', title: item.subject || `Письмо #${item.id}`, desc: [item.sender, item.sender_email, item.received_at].filter(Boolean).join(' · ') || 'Письмо', chip: 'Письмо', entityType: 'email', entityId: Number(item.id || 0), action: () => openOmniSearchResult('email', Number(item.id || 0), 'emails') },
            [item.subject, item.sender, item.sender_email, item.body_text, item.body_preview],
        );
    });
    return rankedSearchResults(bucket, 10);
}

function commandPaletteFilterLocal(query) {
    const q = String(query || '').toLowerCase().trim();
    const commands = commandPaletteStaticCommands().filter(item => {
        if (!q) return true;
        return matchesSearchNeedle([item.title, item.desc, item.group, item.keywords], q);
    });
    const sections = sectionSearchMatches(q).map(item => ({
        group: 'Разделы',
        icon: item.icon,
        title: item.title,
        desc: item.desc,
        chip: 'Раздел',
        action: item.action,
    }));
    return [...commands, ...sections, ...commandPaletteEntityCommands(q)].slice(0, 20);
}

function commandPaletteRender() {
    const list = document.getElementById('commandPaletteList');
    if (!list) return;
    if (!commandPaletteResults.length) {
        list.innerHTML = '<div class="command-palette-empty">Ничего не найдено. Попробуй “документ”, “оплата”, “проект” или “задача”.</div>';
        return;
    }
    let previousGroup = '';
    list.innerHTML = commandPaletteResults.map((item, index) => {
        const section = item.group !== previousGroup ? `<div class="command-palette-section">${escapeHtml(item.group || 'Команды')}</div>` : '';
        previousGroup = item.group;
        return `${section}
            <button class="command-palette-item ${index === commandPaletteSelectedIndex ? 'is-active' : ''}" data-command-index="${index}" type="button">
                <span class="command-palette-icon">${escapeHtml(item.icon || 'GO')}</span>
                <span class="command-palette-item__body">
                    <span class="command-palette-title">${escapeHtml(item.title)}</span>
                    <span class="command-palette-desc">${escapeHtml(item.desc || '')}</span>
                </span>
                <span class="command-palette-chip">${escapeHtml(item.chip || item.group || 'Команда')}</span>
            </button>`;
    }).join('');
}

async function commandPaletteSearch(query) {
    const seq = ++commandPaletteSeq;
    commandPaletteResults = commandPaletteFilterLocal(query);
    commandPaletteSelectedIndex = 0;
    commandPaletteRender();
    const q = String(query || '').trim();
    if (!q) return;
    try {
        const server = await apiCall(`/search?q=${encodeURIComponent(q)}&limit=8`);
        if (seq !== commandPaletteSeq || !server || !Array.isArray(server.items)) return;
        const existing = new Set(commandPaletteResults.map(item => `${String(item.title).toLowerCase()}:${String(item.chip || item.group).toLowerCase()}`));
        server.items.forEach(item => {
            const entityType = String(item.entity_type || item.type || '').replace(/[^a-zA-Z0-9_]/g, '');
            const entityId = Number(item.entity_id || item.id || 0);
            const title = item.title || `Запись #${entityId}`;
            const key = `${String(title).toLowerCase()}:${String(item.type_label || entityType).toLowerCase()}`;
            if (existing.has(key)) return;
            existing.add(key);
            commandPaletteResults.push({
                group: 'Найдено',
                icon: omniSearchIconFor(item),
                title,
                desc: item.meta || '',
                chip: item.type_label || entityType || 'Запись',
                action: () => openOmniSearchResult(entityType, entityId, String(item.view || '').replace(/[^a-zA-Z0-9_]/g, '')),
            });
        });
        commandPaletteResults = commandPaletteResults.slice(0, 20);
        commandPaletteRender();
    } catch (error) {
        console.warn('Command palette server search unavailable', error);
    }
}

function ensureCommandPalette() {
    if (document.getElementById('commandPaletteOverlay')) return;
    document.body.insertAdjacentHTML('beforeend', `
        <div id="commandPaletteOverlay" class="command-palette-backdrop">
            <div class="command-palette" role="dialog" aria-modal="true" aria-label="Командная палитра">
                <div class="command-palette-header">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="var(--secondary)" stroke-width="2"><circle cx="11" cy="11" r="8"></circle><path d="M21 21l-4.3-4.3"></path></svg>
                    <input id="commandPaletteInput" class="command-palette-input" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Команда или запись: документ, оплата, проект, задача...">
                    <span id="commandPaletteShortcut" class="command-palette-shortcut"></span>
                    <button id="commandPaletteCloseBtn" class="command-palette-close" type="button" aria-label="Закрыть палитру">×</button>
                </div>
                <div id="commandPaletteList" class="command-palette-list"></div>
                <div class="command-palette-footer">
                    <span><span class="command-palette-kbd">↑</span> <span class="command-palette-kbd">↓</span> выбор</span>
                    <span><span class="command-palette-kbd">Enter</span> открыть</span>
                    <span><span class="command-palette-kbd">Esc</span> закрыть</span>
                </div>
            </div>
        </div>
    `);
    const overlay = document.getElementById('commandPaletteOverlay');
    const input = document.getElementById('commandPaletteInput');
    overlay.addEventListener('mousedown', event => {
        if (event.target === overlay) closeCommandPalette();
    });
    document.getElementById('commandPaletteList').addEventListener('click', event => {
        const button = event.target.closest('[data-command-index]');
        if (!button) return;
        const item = commandPaletteResults[Number(button.dataset.commandIndex || 0)];
        if (item && typeof item.action === 'function') commandPaletteRunSafely(item.action);
    });
    document.getElementById('commandPaletteCloseBtn')?.addEventListener('click', () => closeCommandPalette());
    input.addEventListener('input', () => commandPaletteSearch(input.value));
    input.addEventListener('keydown', event => {
        if (event.key === 'ArrowDown') {
            event.preventDefault();
            commandPaletteSelectedIndex = Math.min(commandPaletteSelectedIndex + 1, commandPaletteResults.length - 1);
            commandPaletteRender();
        } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            commandPaletteSelectedIndex = Math.max(commandPaletteSelectedIndex - 1, 0);
            commandPaletteRender();
        } else if (event.key === 'Enter') {
            event.preventDefault();
            const item = commandPaletteResults[commandPaletteSelectedIndex];
            if (item && typeof item.action === 'function') commandPaletteRunSafely(item.action);
        } else if (event.key === 'Escape') {
            event.preventDefault();
            closeCommandPalette();
        }
    });
    updateCommandPaletteShortcutHints();
}

window.openCommandPalette = function(initialQuery = '') {
    ensureCommandPalette();
    closeOmniSearchResults();
    closeNotificationDropdown();
    const overlay = document.getElementById('commandPaletteOverlay');
    const input = document.getElementById('commandPaletteInput');
    overlay.style.display = 'flex';
    overlay.setAttribute('aria-hidden', 'false');
    input.value = initialQuery || '';
    commandPaletteSearch(input.value);
    window.setTimeout(() => {
        input.focus();
        input.select();
    }, 0);
};

window.previewCommandPalette = function(query = '') {
    openCommandPalette(String(query || ''));
};

function omniSearchActionFor(item) {
    const type = String(item.entity_type || item.type || '').toLowerCase();
    const id = item.id ?? item.entity_id ?? '';
    if (type === 'project' && id) return `openProject(${Number(id)}); closeOmniSearchResults();`;
    const viewByType = {
        client: 'clients',
        document: 'documents',
        task: 'tasks',
        finance_payment: 'finance',
        finance_request: 'finance',
        finance_obligation: 'finance',
        purchase_order: 'supply',
        procurement_request: 'supply',
        stock_reservation: 'supply',
        inventory_document: 'nomenclature',
        production_order: 'production',
        service_case: 'service',
        resource_allocation: 'resources',
        internal_request: 'requests',
        expense_request: 'expenses',
        meeting: 'meetings',
        chat: 'messenger',
        feed_post: 'messenger',
        lead: 'leads',
        deal: 'deals',
        contract: 'contract360',
        epl_waybill: 'accounting',
        approval: 'approvals',
        email: 'emails',
    };
    const targetView = String(item.view || item.view_name || viewByType[type] || 'dashboard');
    const safeView = /^[a-z0-9_]+$/i.test(targetView) ? targetView : 'dashboard';
    return `navigateTo('${safeView}'); closeOmniSearchResults();`;
}

function omniSearchIconFor(item) {
    const type = String(item.entity_type || item.type || '').toLowerCase();
    if (type === 'project') return 'PR';
    if (type === 'client') return 'CL';
    if (type === 'document') return 'DOC';
    if (type === 'task') return 'TSK';
    if (type === 'lead') return 'LEAD';
    if (type === 'deal') return 'DEAL';
    if (type.startsWith('finance_')) return 'FIN';
    if (type === 'purchase_order' || type === 'procurement_request') return 'PUR';
    if (type === 'stock_reservation' || type === 'inventory_document') return 'STK';
    if (type === 'production_order') return 'MFG';
    if (type === 'contract') return 'CTR';
    if (type === 'epl_waybill') return 'EPL';
    if (type === 'approval') return 'OK';
    if (type === 'email') return 'MAIL';
    return item.icon || 'GO';
}

function closeOmniSearchResults() {
    const box = document.getElementById('omniSearchResults');
    omniSearchResults = [];
    omniSearchSelectedIndex = -1;
    setFloatingPanelVisibility(box, false, 'flex');
}

function closeNotificationDropdown() {
    if (typeof setNotificationDropdownState === 'function') setNotificationDropdownState(false);
}

window.handleOmniSearchEscape = function(event) {
    if (event) {
        event.preventDefault();
        event.stopPropagation();
    }
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        writeTopbarSearchQuery('');
        searchInput.blur();
    }
    closeOmniSearchResults();
    filterProjects();
};

window.handleOmniSearchKeydown = function(event) {
    if (!event) return;
    if (event.key === 'Escape') {
        window.handleOmniSearchEscape(event);
        return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    const box = document.getElementById('omniSearchResults');
    const isOpen = Boolean(box && !box.classList.contains('krd-is-hidden'));
    if (!isOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
        event.preventDefault();
        window.openOmniSearchSuggestions();
        return;
    }
    if (event.key === 'ArrowDown') {
        event.preventDefault();
        moveOmniSearchSelection(1);
        return;
    }
    if (event.key === 'ArrowUp') {
        event.preventDefault();
        moveOmniSearchSelection(-1);
        return;
    }
    if (event.key === 'Enter' && isOpen) {
        event.preventDefault();
        activateOmniSearchSelection();
    }
};

window.handleOmniSearchBlur = function() {
    window.setTimeout(() => {
        const wrapper = document.querySelector('.search-bar, .krd-topbar-search');
        const activeEl = document.activeElement;
        if (wrapper && activeEl && wrapper.contains(activeEl)) return;
        closeOmniSearchResults();
    }, 120);
};

function omniStarterResults() {
    const quickActions = quickSearchActionCatalog().slice(0, 4).map((action, index) => ({
        type: 'Команда',
        title: action.title,
        desc: action.desc,
        link: `runQuickSearchCommand(${index})`,
        icon: action.icon || 'GO',
    }));
    const sections = navigationSearchCatalog().slice(0, 6).map(section => ({
        type: 'Раздел',
        title: section.title,
        desc: section.desc,
        link: section.view ? `openSearchSection('${section.view}')` : 'closeOmniSearchResults()',
        icon: section.icon || 'NAV',
    }));
    return [...quickActions, ...sections];
}

function clampOmniSearchSelection(index = 0) {
    if (!omniSearchResults.length) return -1;
    return Math.max(0, Math.min(Number(index || 0), omniSearchResults.length - 1));
}

function syncOmniSearchSelectionIntoView() {
    const box = document.getElementById('omniSearchResults');
    if (!box || omniSearchSelectedIndex < 0) return;
    const active = box.querySelector(`.omni-search-item[data-omni-index="${omniSearchSelectedIndex}"]`);
    if (active && typeof active.scrollIntoView === 'function') active.scrollIntoView({ block: 'nearest' });
}

function moveOmniSearchSelection(direction = 1) {
    if (!omniSearchResults.length) return;
    const current = omniSearchSelectedIndex >= 0 ? omniSearchSelectedIndex : 0;
    omniSearchSelectedIndex = clampOmniSearchSelection(current + Number(direction || 0));
    const box = document.getElementById('omniSearchResults');
    if (box) renderOmniResults(box, omniSearchResults);
}

function activateOmniSearchSelection() {
    if (omniSearchSelectedIndex < 0) return false;
    const box = document.getElementById('omniSearchResults');
    const active = box?.querySelector(`.omni-search-item[data-omni-index="${omniSearchSelectedIndex}"]`);
    if (!active) return false;
    active.click();
    return true;
}

function workflowFocusForSearchType(type) {
    const map = {
        document: { key: 'document', selector: id => `[data-document-id="${id}"]` },
        task: { key: 'task', selector: id => `[data-task-id="${id}"]` },
        finance_payment: { key: 'finance', selector: id => `[data-finance-id="${id}"]` },
        lead: { key: 'lead', selector: () => '.crm-registry-table tr.is-selected' },
        deal: { key: 'deal', selector: () => '.crm-registry-table tr.is-selected' },
        purchase_order: { key: 'purchase', selector: id => `[data-purchase-id="${id}"]` },
        production_order: { key: 'production', selector: id => `[data-production-id="${id}"]` },
        approval: { key: 'approval', selector: id => `[data-approval-id="${id}"]` },
        email: { key: 'email', selector: id => `[data-email-id="${id}"]` },
    };
    return map[type] || null;
}

function focusSearchResultRow(type, id, delay = 140) {
    const focus = workflowFocusForSearchType(type);
    if (!focus || !id) return;
    if (typeof markWorkflowFocus === 'function') markWorkflowFocus(focus.key, Number(id));
    window.setTimeout(() => {
        const selector = focus.selector(Number(id));
        if (typeof scrollToWorkflowTarget === 'function') scrollToWorkflowTarget(selector, { block: 'center' });
    }, delay);
}

function documentTabForSearchResult(doc) {
    if (!doc) return '';
    if (doc.status === 'draft') return 'drafts';
    if (String(doc.type || '').startsWith('internal_')) return 'internal';
    return doc.type || 'incoming';
}

window.openOmniSearchResult = async function(entityType, entityId, viewName = '') {
    const type = String(entityType || '').toLowerCase();
    const id = Number(entityId || 0);
    closeOmniSearchResults();

    if (type === 'project' && id && typeof openProject === 'function') {
        openProject(id);
        return;
    }

    if (type === 'client' && id) {
        if (typeof loadClients === 'function') await loadClients();
        if (typeof openClientCard === 'function') {
            await openClientCard(id);
            return;
        }
        navigateTo('clients');
        return;
    }

    if (type === 'document' && id) {
        if (typeof loadDocuments === 'function') await loadDocuments();
        const doc = (documentsDB || []).find(item => Number(item.id) === id);
        focusSearchResultRow(type, id, 180);
        navigateTo('documents');
        const targetTab = documentTabForSearchResult(doc);
        if (targetTab && typeof switchDocTab === 'function') switchDocTab(targetTab);
        return;
    }

    if (type === 'task' && id) {
        if (typeof loadTasks === 'function') await loadTasks();
        const task = (tasksDB || []).find(item => Number(item.id) === id);
        focusSearchResultRow(type, id, 180);
        navigateTo('tasks');
        if (task && typeof switchTaskTab === 'function') switchTaskTab(task.status === 'completed' ? 'completed' : 'active');
        return;
    }

    if (type === 'lead' && id) {
        if (typeof loadCrmLeads === 'function') await loadCrmLeads();
        if (typeof openOutreachJourneyByLead === 'function') await openOutreachJourneyByLead(id);
        else navigateTo('myProspecting');
        return;
    }

    if (type === 'deal' && id) {
        if (typeof loadCrmDeals === 'function') await loadCrmDeals();
        if (typeof openOutreachJourneyByDeal === 'function') await openOutreachJourneyByDeal(id);
        else navigateTo('myProspecting');
        return;
    }

    if (type === 'contract' && id && typeof openContractCard === 'function') {
        await openContractCard(id);
        return;
    }

    if (type === 'cr_contract' && id) {
        // renderContractRegistry opens the contract from #cr=<id>
        history.replaceState(null, '', `${location.pathname}${location.search}#cr=${id}`);
        navigateTo('contract360');
        return;
    }

    if (type === 'epl_waybill' && id && typeof openEplModuleForWaybill === 'function') {
        await openEplModuleForWaybill(id);
        return;
    }

    if (type === 'email' && id) {
        if (typeof currentEmailFilter !== 'undefined') currentEmailFilter = 'all';
        focusSearchResultRow(type, id, 260);
        navigateTo('emails');
        return;
    }

    const targetView = String(viewName || ({
        finance_request: 'finance',
        finance_obligation: 'finance',
        procurement_request: 'supply',
        stock_reservation: 'supply',
        inventory_document: 'nomenclature',
        user: 'admin',
    }[type] || 'dashboard'));
    const safeView = /^[a-z0-9_]+$/i.test(targetView) ? targetView : 'dashboard';
    // hidden sections: just mark the notification read instead of a "скрыт для твоей роли" toast
    if (typeof canAccessViewForCurrentRole === 'function' && !canAccessViewForCurrentRole(safeView)) return;
    focusSearchResultRow(type, id, 180);
    navigateTo(safeView);
};

function renderOmniResults(resBox, results) {
    omniSearchResults = Array.isArray(results) ? [...results] : [];
    omniSearchSelectedIndex = clampOmniSearchSelection(omniSearchSelectedIndex >= 0 ? omniSearchSelectedIndex : 0);
    resBox.dataset.state = results.length ? 'results' : 'empty';
    if (results.length === 0) {
        omniSearchSelectedIndex = -1;
        resBox.innerHTML = `
            <div class="omni-search-empty">
                <div class="omni-search-empty__title">Ничего не найдено</div>
                <div class="omni-search-empty__text">Попробуй название раздела, номер договора, клиента или задачу.</div>
            </div>
        `;
    } else {
        const groups = results.reduce((acc, item) => {
            const type = String(item.type || 'Результаты').trim() || 'Результаты';
            if (!acc.has(type)) acc.set(type, []);
            acc.get(type).push(item);
            return acc;
        }, new Map());

        let renderIndex = 0;
        resBox.innerHTML = Array.from(groups.entries()).map(([type, items]) => `
            <section class="omni-search-section">
                <div class="omni-search-group">
                    <span>${escapeHtml(type)}</span>
                    <span class="omni-search-group__count">${items.length}</span>
                </div>
                <div class="omni-search-section__items">
                    ${items.map(r => {
                        const itemIndex = renderIndex++;
                        const desc = escapeHtml((r.desc || '').substring(0, 160));
                        return `
                        <button class="omni-search-item ${itemIndex === omniSearchSelectedIndex ? 'is-active' : ''}" data-omni-index="${itemIndex}" type="button" onclick="${r.link}">
                            <span class="omni-search-item__icon">${escapeHtml(r.icon)}</span>
                            <span class="omni-search-item__body">
                                <span class="omni-search-item__title">${escapeHtml(r.title)}</span>
                                ${desc ? `<span class="omni-search-item__desc">${desc}</span>` : ''}
                            </span>
                        </button>
                    `;
                    }).join('')}
                </div>
            </section>
        `).join('');
    }
    setFloatingPanelVisibility(resBox, true, 'flex');
    syncOmniSearchSelectionIntoView();
}

function collectLocalOmniSearchResults(q) {
    const seq = ++omniSearchSeq;
    const bucket = new Map();
    const push = (item, values, boost = 0) => {
        const score = searchMatchScore(values, q);
        mergeRankedSearchResult(bucket, item, score >= 0 ? score + boost : score);
    };
    quickSearchActionCatalog().forEach((action, index) => {
        const score = q.startsWith('/')
            ? 900 - index
            : searchMatchScore([action.title, action.desc, action.chip || '', action.type || ''], q);
        mergeRankedSearchResult(bucket, {
            type: 'Команда',
            title: action.title,
            desc: action.desc,
            link: `runQuickSearchCommand(${index})`,
            icon: action.icon || 'GO',
            entityType: `command:${index}`,
            entityId: index,
        }, score);
    });
    sectionSearchMatches(q).forEach(section => {
        const navItem = navigationSearchCatalog().find(item => item.title === section.title);
        push({
            type: 'Раздел',
            title: section.title,
            desc: section.desc,
            link: navItem?.view ? `openSearchSection('${navItem.view}')` : "closeOmniSearchResults();",
            icon: section.icon,
            entityType: 'section',
            entityId: navItem?.view || section.title,
        }, [section.title, section.desc, section.view]);
    });
    projectsDB.forEach(p => {
        push(
            { type: 'Проект', title: p.name, desc: p.contract, link: `openProject(${p.id}); closeOmniSearchResults();`, icon: 'PR', entityType: 'project', entityId: Number(p.id || 0) },
            [p.name, p.contract, p.client, p.manager],
            String(p.contract || '').toLowerCase() === q ? 140 : 0,
        );
    });
    clientsDB.forEach(c => {
        push(
            { type: 'Клиент', title: c.name, desc: c.inn || c.contact || 'контрагент', link: `openOmniSearchResult('client', ${Number(c.id || 0)}, 'clients')`, icon: 'CL', entityType: 'client', entityId: Number(c.id || 0) },
            [c.name, c.inn, c.contact],
        );
    });
    documentsDB.forEach(d => {
        push(
            { type: 'Документ', title: `№ ${d.number}`, desc: d.subject, link: `openOmniSearchResult('document', ${Number(d.id || 0)}, 'documents')`, icon: 'DOC', entityType: 'document', entityId: Number(d.id || 0) },
            [d.number, d.subject, d.correspondent, d.type, d.status],
        );
    });
    tasksDB.forEach(t => {
        push(
            { type: 'Поручение', title: t.title, desc: `Исполнитель: ${t.executor}`, link: `openOmniSearchResult('task', ${Number(t.id || 0)}, 'tasks')`, icon: 'TSK', entityType: 'task', entityId: Number(t.id || 0) },
            [t.title, t.executor, t.description, t.status],
        );
    });
    (crmLeadsDB || []).forEach(lead => {
        push(
            { type: 'Лид', title: lead.title || `Лид #${lead.id}`, desc: `${lead.client_name || 'без компании'} · ${lead.contact_name || lead.source || 'без контакта'}`, link: `openOmniSearchResult('lead', ${Number(lead.id || 0)}, 'leads')`, icon: 'LEAD', entityType: 'lead', entityId: Number(lead.id || 0) },
            [lead.title, lead.client_name, lead.contact_name, lead.contact_email, lead.contact_phone, lead.next_action, lead.source],
        );
    });
    (crmDealsDB || []).forEach(deal => {
        push(
            { type: 'Сделка', title: deal.title || `Сделка #${deal.id}`, desc: `${deal.contract_number || 'без номера'} · ${deal.client_name || 'без клиента'}`, link: `openOmniSearchResult('deal', ${Number(deal.id || 0)}, 'deals')`, icon: 'DEAL', entityType: 'deal', entityId: Number(deal.id || 0) },
            [deal.title, deal.client_name, deal.contract_number, deal.next_action, deal.responsible, deal.stage],
            String(deal.contract_number || '').toLowerCase() === q ? 140 : 0,
        );
    });
    (typeof contractRegistryDB !== 'undefined' && Array.isArray(contractRegistryDB) ? contractRegistryDB : []).forEach(contract => {
        push(
            { type: 'Договор', title: contract.contract_number || contract.title || `Договор #${contract.id}`, desc: [contract.title, contract.client_name, contract.manager_name].filter(Boolean).join(' · '), link: `openOmniSearchResult('contract', ${Number(contract.id || 0)}, 'contract360')`, icon: 'CTR', entityType: 'contract', entityId: Number(contract.id || 0) },
            [contract.contract_number, contract.title, contract.client_name, contract.project_name, contract.manager_name, contract.folder, contract.category],
            String(contract.contract_number || '').toLowerCase() === q ? 180 : 0,
        );
    });
    (typeof emailsDB !== 'undefined' && Array.isArray(emailsDB) ? emailsDB : []).forEach(mail => {
        push(
            { type: 'Письмо', title: mail.subject || `Письмо #${mail.id}`, desc: [mail.sender, mail.sender_email, mail.folder || mail.account_label].filter(Boolean).join(' · '), link: `openOmniSearchResult('email', ${Number(mail.id || 0)}, 'emails')`, icon: 'MAIL', entityType: 'email', entityId: Number(mail.id || 0) },
            [mail.subject, mail.sender, mail.sender_email, mail.body_text, mail.body_preview, mail.folder, mail.account_label],
        );
    });
    return { bucket, seq };
}

function mergeServerOmniSearchResults(bucket, q, serverItems = []) {
    serverItems.forEach(item => {
        const normalized = {
            type: item.type_label || item.type || item.entity_type || 'Результат',
            title: item.title || item.id || 'Найдено',
            desc: item.meta || item.desc || '',
            link: `openOmniSearchResult('${String(item.entity_type || item.type || '').replace(/[^a-zA-Z0-9_]/g, '')}', ${Number(item.entity_id || item.id || 0)}, '${String(item.view || '').replace(/[^a-zA-Z0-9_]/g, '')}')`,
            icon: omniSearchIconFor(item),
            entityType: String(item.entity_type || item.type || ''),
            entityId: Number(item.entity_id || item.id || 0),
        };
        const titleBoost = normalized.entityType === 'contract' && normalizeSearchComparable(normalized.title) === normalizeSearchComparable(q) ? 200 : 0;
        const score = searchMatchScore([normalized.title, normalized.desc, normalized.type, normalized.entityType], q);
        mergeRankedSearchResult(bucket, normalized, score >= 0 ? score + titleBoost : score);
    });
}

async function renderOmniSearchQuery(rawQuery = '', options = {}) {
    const resBox = document.getElementById('omniSearchResults');
    if (!resBox) return [];
    const q = String(rawQuery || '').toLowerCase().trim();
    if (options.syncInput) writeTopbarSearchQuery(rawQuery);
    if (!q) {
        closeOmniSearchResults();
        filterProjects();
        return [];
    }

    filterProjects();

    const { bucket, seq } = collectLocalOmniSearchResults(q);
    const localResults = rankedSearchResults(bucket, 12);
    renderOmniResults(resBox, localResults);

    try {
        if (q.length < 1) return localResults;
        const server = await apiCall(`/search?q=${encodeURIComponent(q)}&limit=8`);
        if (seq !== omniSearchSeq || !server || !Array.isArray(server.items)) return localResults;
        mergeServerOmniSearchResults(bucket, q, server.items);
        const mergedResults = rankedSearchResults(bucket, 12);
        renderOmniResults(resBox, mergedResults);
        return mergedResults;
    } catch (error) {
        console.warn('Server search unavailable, using local omni results', error);
    }
    return localResults;
}

window.handleOmniSearch = async function(explicitQuery = null) {
    const searchInput = document.getElementById('searchInput');
    const resBox = document.getElementById('omniSearchResults');
    if (!searchInput || !resBox) return;
    closeCommandPalette();
    closeNotificationDropdown();
    const query = readTopbarSearchQuery(explicitQuery);
    if (!query) {
        closeOmniSearchResults();
        filterProjects();
        return;
    }
    return renderOmniSearchQuery(query, { syncInput: explicitQuery !== null && explicitQuery !== undefined });
};

window.openOmniSearchSuggestions = function(explicitQuery = null) {
    const searchInput = document.getElementById('searchInput');
    const resBox = document.getElementById('omniSearchResults');
    if (!searchInput || !resBox) return;
    closeCommandPalette();
    closeNotificationDropdown();
    const query = readTopbarSearchQuery(explicitQuery);
    if (query) {
        window.handleOmniSearch(query);
        return;
    }
    renderOmniResults(resBox, omniStarterResults());
};

window.previewOmniSearch = function(query = '') {
    return renderOmniSearchQuery(String(query || ''), { syncInput: true });
};

document.addEventListener('keydown', (e) => {
    const handlers = workspaceShortcutHandlers();
    const actions = orderedWorkspaceShortcutActions();
    for (const actionKey of actions) {
        const handler = handlers[actionKey];
        if (typeof handler !== 'function') continue;
        if (!keyboardEventMatchesShortcut(e, getShortcutConfig(actionKey))) continue;
        e.preventDefault();
        handler();
        return;
    }
});

document.addEventListener('click', (e) => {
    const sb = document.querySelector('.search-bar, .krd-topbar-search');
    const box = document.getElementById('omniSearchResults');
    if (sb && !sb.contains(e.target) && box) closeOmniSearchResults();
});
