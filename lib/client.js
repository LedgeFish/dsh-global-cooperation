window.__ModuleLoader__.load({
  id: 'dsh-global-cooperation',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useEffect, useRef, useState } = React;

    const ACTION = 'global_memory_proposal';
    const PANEL_ID = 'global-memory';
    const TARGETS = [['global_project', '全局项目'], ['global_impression', '全局印象'], ['workspace', '工作区']];
    const KINDS = [['project', '项目概述'], ['progress', '进度结论'], ['change', '改动方法'], ['access', '跨区记录'], ['note', '补充结论']];
    const KIND_LABEL = Object.fromEntries(KINDS);
    const TARGET_LABEL = Object.fromEntries(TARGETS);

    const CSS_TEXT = [
      '.gm-page { min-height: 100%; height: 100%; overflow: auto; box-sizing: border-box; padding: calc(var(--dsh-frame-top-clearance, 0px) + 26px) 34px 56px; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-size: 14px; line-height: 1.55; }',
      '.gm-wrap { max-width: 1120px; margin: 0 auto; }',
      '.gm-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; margin-bottom: 18px; }',
      '.gm-head h1 { margin: 0 0 4px; font-size: 24px; font-weight: 650; letter-spacing: -0.02em; }',
      '.gm-sub { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; max-width: 760px; }',
      '.gm-tabs { display: flex; gap: 4px; border-bottom: 1px solid var(--dsw-alias-border-l1); margin-bottom: 22px; }',
      '.gm-tab { appearance: none; border: 0; background: transparent; color: var(--dsw-alias-label-secondary); padding: 9px 13px 10px; border-bottom: 2px solid transparent; font: inherit; cursor: pointer; border-radius: 6px 6px 0 0; }',
      '.gm-tab:hover { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); }',
      '.gm-tab[aria-selected="true"] { color: var(--dsw-alias-label-primary); border-bottom-color: var(--dsw-alias-brand-primary); font-weight: 600; }',
      '.gm-card { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 18px 20px; margin-bottom: 16px; box-sizing: border-box; }',
      '.gm-card-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 10px; }',
      '.gm-card h2 { margin: 0; font-size: 16px; font-weight: 620; }',
      '.gm-card h3 { margin: 0 0 8px; font-size: 14px; font-weight: 620; }',
      '.gm-hint { color: var(--dsw-alias-label-secondary); font-size: 12.5px; margin: 0 0 12px; }',
      '.gm-muted { color: var(--dsw-alias-label-secondary); }',
      '.gm-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); height: 30px; padding: 0 11px; border-radius: 8px; font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap; }',
      '.gm-btn:hover:not(:disabled) { border-color: var(--dsw-alias-brand-primary); }',
      '.gm-btn:disabled { opacity: 0.45; cursor: default; }',
      '.gm-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: #fff; }',
      '.gm-btn-ghost { background: transparent; border-color: transparent; color: var(--dsw-alias-label-secondary); }',
      '.gm-btn-ghost:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); }',
      '.gm-btn-danger { color: var(--dsw-alias-state-error-primary); }',
      '.gm-btn:focus-visible, .gm-input:focus-visible, .gm-select:focus-visible, .gm-check:focus-visible, .gm-stage-check:focus-visible, .gm-ws-item:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }',
      '.gm-input, .gm-select { box-sizing: border-box; width: 100%; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); border-radius: 8px; padding: 8px 10px; font: inherit; line-height: 1.5; }',
      'textarea.gm-input { resize: vertical; min-height: 64px; }',
      '.gm-form-row { display: flex; gap: 8px; align-items: flex-start; margin-top: 10px; }',
      '.gm-form-row .gm-select { width: 140px; flex: 0 0 auto; }',
      '.gm-form-row .gm-input { flex: 1; }',
      '.gm-counter { font-size: 11.5px; color: var(--dsw-alias-label-secondary); text-align: right; margin-top: 3px; }',
      '.gm-list { display: flex; flex-direction: column; gap: 9px; }',
      '.gm-entry { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 11px 12px; background: var(--dsw-alias-bg-base); }',
      '.gm-entry-text { margin: 0 0 7px; white-space: pre-wrap; overflow-wrap: anywhere; }',
      '.gm-entry-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; color: var(--dsw-alias-label-secondary); font-size: 12px; }',
      '.gm-entry-actions { display: flex; gap: 4px; margin-left: auto; }',
      '.gm-tag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-size: 11.5px; }',
      '.gm-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }',
      '.gm-stat { background: var(--dsw-alias-bg-layer-1); border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 14px 16px; }',
      '.gm-stat strong { display: block; font-size: 24px; line-height: 1.2; font-weight: 650; }',
      '.gm-stat span { color: var(--dsw-alias-label-secondary); font-size: 12px; }',
      '.gm-ws-layout { display: grid; grid-template-columns: 270px minmax(0, 1fr); gap: 16px; align-items: start; }',
      '.gm-ws-list { display: flex; flex-direction: column; gap: 6px; }',
      '.gm-ws-item { appearance: none; text-align: left; border: 1px solid transparent; background: transparent; color: var(--dsw-alias-label-primary); padding: 10px 11px; border-radius: 10px; font: inherit; cursor: pointer; }',
      '.gm-ws-item:hover { background: var(--dsw-alias-bg-layer-1); }',
      '.gm-ws-item[aria-current="true"] { background: var(--dsw-alias-bg-layer-1); border-color: var(--dsw-alias-border-l2); }',
      '.gm-ws-name { display: flex; align-items: center; gap: 7px; font-weight: 600; }',
      '.gm-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--dsw-alias-state-idle-primary); flex: none; }',
      '.gm-dot.on { background: var(--dsw-alias-state-success-primary); }',
      '.gm-ws-path { margin: 3px 0 0 14px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
      '.gm-ws-counts { margin: 3px 0 0 14px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }',
      '.gm-perm-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 7px 18px; }',
      '.gm-perm { display: flex; align-items: flex-start; gap: 8px; cursor: pointer; }',
      '.gm-perm input { margin-top: 3px; accent-color: var(--dsw-alias-brand-primary); }',
      '.gm-perm small { display: block; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }',
      '.gm-stage { border-top: 1px solid var(--dsw-alias-border-l1); padding: 11px 0; display: flex; gap: 10px; align-items: flex-start; }',
      '.gm-stage:first-child { border-top: 0; padding-top: 0; }',
      '.gm-stage-check { flex: none; width: 22px; height: 22px; margin-top: 1px; border-radius: 6px; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-base); color: #fff; cursor: pointer; font: inherit; line-height: 18px; padding: 0; }',
      '.gm-stage-check[aria-checked="true"] { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); }',
      '.gm-stage-body { flex: 1; min-width: 0; }',
      '.gm-stage-title { font-weight: 600; overflow-wrap: anywhere; }',
      '.gm-stage-title.done { color: var(--dsw-alias-label-secondary); text-decoration: line-through; }',
      '.gm-stage-note { margin: 2px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }',
      '.gm-stage-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 4px; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }',
      '.gm-approvers { display: flex; flex-wrap: wrap; gap: 6px 12px; }',
      '.gm-approvers label { display: flex; align-items: center; gap: 5px; font-size: 12px; }',
      '.gm-approvers input { accent-color: var(--dsw-alias-brand-primary); }',
      '.gm-details { margin-top: 8px; }',
      '.gm-details summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }',
      '.gm-sessions { margin: 8px 0 0; padding: 0; list-style: none; max-height: 180px; overflow: auto; }',
      '.gm-sessions li { display: flex; align-items: center; gap: 8px; padding: 3px 0; font-size: 12.5px; }',
      '.gm-queue-item { display: flex; gap: 8px; padding: 5px 0; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 12.5px; }',
      '.gm-queue-item:first-child { border-top: 0; }',
      '.gm-queue-seq { color: var(--dsw-alias-label-secondary); flex: none; }',
      '.gm-banner { padding: 9px 12px; border-radius: 9px; margin-bottom: 12px; font-size: 13px; }',
      '.gm-banner.error { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent); color: var(--dsw-alias-state-error-primary); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, transparent); }',
      '.gm-banner.ok { background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent); color: var(--dsw-alias-state-success-primary); border: 1px solid color-mix(in srgb, var(--dsw-alias-state-success-primary) 35%, transparent); }',
      '.gm-empty { color: var(--dsw-alias-label-secondary); font-size: 12.5px; padding: 8px 0; }',
      '.gm-load { padding: 60px 0; text-align: center; color: var(--dsw-alias-label-secondary); }',
      '.gm-settings-row { display: grid; grid-template-columns: 260px minmax(0, 1fr); gap: 12px 18px; align-items: start; margin-bottom: 14px; }',
      '.gm-settings-row label { font-weight: 560; }',
      '.gm-settings-row small { display: block; color: var(--dsw-alias-label-secondary); font-weight: 400; font-size: 12px; margin-top: 2px; }',
      '.gm-code { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 12px; background: var(--dsw-alias-bg-base); border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 8px 10px; overflow-wrap: anywhere; }',
      '.gm-card-proposal { display: flex; flex-direction: column; gap: 10px; }',
      '.gm-proposal-item { border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; padding: 9px 10px; background: var(--dsw-alias-bg-base); }',
      '.gm-proposal-top { display: flex; gap: 8px; align-items: center; margin-bottom: 6px; }',
      '.gm-proposal-top .gm-select { width: 128px; flex: none; }',
      '.gm-proposal-actions { display: flex; justify-content: flex-end; align-items: center; gap: 6px; }',
      '@media (max-width: 820px) { .gm-page { padding-left: 18px; padding-right: 18px; } .gm-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .gm-ws-layout { grid-template-columns: 1fr; } .gm-settings-row { grid-template-columns: 1fr; } .gm-perm-grid { grid-template-columns: 1fr; } .gm-head { flex-direction: column; } }',
    ].join('\n');

    function fmtTime(value) {
      if (!value) return '';
      const d = new Date(value);
      if (Number.isNaN(d.getTime())) return String(value);
      const p = (n) => String(n).padStart(2, '0');
      return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
    }
    function sourceText(source) {
      if (!source || !source.sessionId || source.sessionId === 'user') return '[主人]';
      return '[' + (source.title || '未命名会话') + ']';
    }
    function sourceTitle(source) {
      if (!source || !source.sessionId || source.sessionId === 'user') return '主人';
      return '会话 ID: ' + source.sessionId;
    }
    function charCount(text) { return Array.from(String(text || '')).length; }
    function parseError(payload) { return payload && payload.message ? payload.message : '操作没有完成'; }

    async function readState() {
      const res = await fetch('/global-memory/api/state', { cache: 'no-store' });
      const payload = await res.json().catch(() => ({ ok: false, message: '读取接口返回无法解析（HTTP ' + res.status + '）' }));
      if (!payload.ok) throw new Error(parseError(payload));
      return payload.state;
    }
    async function postAction(payload) {
      const res = await fetch('/global-memory/api/action', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({ ok: false, message: '保存接口返回无法解析（HTTP ' + res.status + '）' }));
      if (!data.ok) throw new Error(parseError(data));
      return data;
    }

    function EntryList({ title, hint, entries, scope, workspaceId, maxChars, run, busy, withKind, emptyText }) {
      const [text, setText] = useState('');
      const [kind, setKind] = useState('note');
      const [editingId, setEditingId] = useState(null);
      const [editText, setEditText] = useState('');
      const [editKind, setEditKind] = useState('note');
      const [localError, setLocalError] = useState('');
      const adding = async () => {
        const value = text.trim();
        if (!value) { setLocalError('先写一句结论。'); return; }
        if (charCount(value) > maxChars) { setLocalError('超过当前上限 ' + maxChars + ' 字，请先压缩内容。'); return; }
        setLocalError('');
        try { await run({ action: 'entry.save', scope, workspaceId, text: value, ...(withKind ? { kind } : {}) }); setText(''); }
        catch (error) { setLocalError(error.message); }
      };
      const startEdit = (entry) => { setEditingId(entry.id); setEditText(entry.text); setEditKind(entry.kind || 'note'); setLocalError(''); };
      const saveEdit = async (entry) => {
        const value = editText.trim();
        if (!value) { setLocalError('内容不能为空。'); return; }
        if (charCount(value) > maxChars) { setLocalError('超过当前上限 ' + maxChars + ' 字，请先压缩内容。'); return; }
        try {
          await run({ action: 'entry.save', scope, workspaceId, id: entry.id, text: value, ...(withKind ? { kind: editKind } : {}) });
          setEditingId(null); setLocalError('');
        } catch (error) { setLocalError(error.message); }
      };
      const remove = async (entry) => {
        if (!window.confirm('删除这条记忆？这个操作会同步写入历史。')) return;
        try { await run({ action: 'entry.delete', scope, workspaceId, id: entry.id }); setLocalError(''); }
        catch (error) { setLocalError(error.message); }
      };
      return h('section', { className: 'gm-card' },
        h('div', { className: 'gm-card-head' }, h('div', null, h('h2', null, title), hint ? h('p', { className: 'gm-hint', style: { margin: '3px 0 0' } }, hint) : null)),
        localError ? h('div', { className: 'gm-banner error', role: 'alert' }, localError) : null,
        (entries && entries.length) ? h('div', { className: 'gm-list' }, entries.map((entry) => h('div', { className: 'gm-entry', key: entry.id },
          editingId === entry.id
            ? h(React.Fragment, null,
              h('textarea', { className: 'gm-input', rows: 3, value: editText, onChange: (e) => setEditText(e.target.value), 'aria-label': '编辑记忆内容' }),
              h('div', { className: 'gm-counter' }, charCount(editText) + ' / ' + maxChars),
              h('div', { className: 'gm-form-row' },
                withKind ? h('select', { className: 'gm-select', value: editKind, onChange: (e) => setEditKind(e.target.value), 'aria-label': '记忆类型' }, KINDS.map(([value, label]) => h('option', { key: value, value }, label))) : null,
                h('div', { style: { flex: 1 } }),
                h('button', { className: 'gm-btn gm-btn-primary', disabled: busy, onClick: () => void saveEdit(entry) }, '保存'),
                h('button', { className: 'gm-btn', disabled: busy, onClick: () => setEditingId(null) }, '取消')))
            : h(React.Fragment, null,
              h('p', { className: 'gm-entry-text' }, entry.text),
              h('div', { className: 'gm-entry-meta' },
                withKind ? h('span', { className: 'gm-tag' }, KIND_LABEL[entry.kind] || '补充结论') : null,
                h('span', { title: sourceTitle(entry.source) }, '来源 ' + sourceText(entry.source)),
                h('span', null, '更新 ' + fmtTime(entry.updatedAt)),
                h('span', { className: 'gm-entry-actions' },
                  h('button', { className: 'gm-btn gm-btn-ghost', disabled: busy, onClick: () => startEdit(entry) }, '编辑'),
                  h('button', { className: 'gm-btn gm-btn-ghost gm-btn-danger', disabled: busy, onClick: () => void remove(entry) }, '删除')))))
          )) : h('p', { className: 'gm-empty' }, emptyText || '还没有记录。'),
        h('div', { className: 'gm-form-row' },
          withKind ? h('select', { className: 'gm-select', value: kind, onChange: (e) => setKind(e.target.value), 'aria-label': '新增记忆类型' }, KINDS.map(([value, label]) => h('option', { key: value, value }, label))) : null,
          h('div', { style: { flex: 1, minWidth: 0 } },
            h('textarea', { className: 'gm-input', rows: 2, placeholder: withKind ? '新增一条工作区结论…' : '新增一条一句话记忆…', value: text, onChange: (e) => setText(e.target.value), 'aria-label': '新增记忆内容' }),
            h('div', { className: 'gm-counter' }, charCount(text) + ' / ' + maxChars))),
        h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } },
          h('button', { className: 'gm-btn gm-btn-primary', disabled: busy || !text.trim(), onClick: () => void adding() }, '添加')));
    }

    function GlobalMemory({ data, run, busy }) {
      return h(React.Fragment, null,
        h('section', { className: 'gm-card' },
          h('h2', null, '共享范围'),
          h('p', { className: 'gm-hint', style: { marginBottom: 0 } }, '这里保存所有已启用工作区共享的结论。工作区自己的进度、实现方法留在它自己的独立记忆里。主人稳定偏好叫“印象”，项目事实叫“项目”。条数不限，但每条只讲一件事。')),
        h(EntryList, { title: '全局项目', hint: '默认最多 ' + data.settings.globalMaxChars + ' 字；描述正在做的一个项目，不写技术流水账。', entries: data.global.projects, scope: 'global_project', maxChars: data.settings.globalMaxChars, run, busy, emptyText: '还没有全局项目概述。' }),
        h(EntryList, { title: '全局印象', hint: '默认最多 ' + data.settings.globalMaxChars + ' 字；只写主人稳定的操作习惯、偏好和基准要求。涉及主人时统一写“主人”。', entries: data.global.impressions, scope: 'global_impression', maxChars: data.settings.globalMaxChars, run, busy, emptyText: '还没有全局印象。' }));
    }

    function ApproverPicker({ sessions, value, onChange }) {
      const list = Array.isArray(sessions) ? sessions : [];
      return h('div', { className: 'gm-approvers' }, list.length ? list.map((session) => h('label', { key: session.id, title: '会话 ID: ' + session.id },
        h('input', { type: 'checkbox', checked: value.includes(session.id), onChange: (e) => {
          const next = e.target.checked ? [...value, session.id] : value.filter((id) => id !== session.id);
          onChange(next);
        } }),
        h('span', null, '[' + (session.title || session.id) + ']' + (session.live ? ' · 在线' : '')))) : h('span', { className: 'gm-muted' }, '这个工作区还没有会话。'));
    }

    function StageList({ ws, run, busy }) {
      const [showAdd, setShowAdd] = useState(false);
      const [newTitle, setNewTitle] = useState('');
      const [newNote, setNewNote] = useState('');
      const [newApprovers, setNewApprovers] = useState([]);
      const [editingId, setEditingId] = useState(null);
      const [editTitle, setEditTitle] = useState('');
      const [editNote, setEditNote] = useState('');
      const [editApprovers, setEditApprovers] = useState([]);
      const [localError, setLocalError] = useState('');
      const add = async () => {
        if (!newTitle.trim()) { setLocalError('阶段需要一个标题，例如“P1 框架搭建”。'); return; }
        try {
          await run({ action: 'stage.save', workspaceId: ws.id, title: newTitle, note: newNote, approvers: newApprovers });
          setNewTitle(''); setNewNote(''); setNewApprovers([]); setShowAdd(false); setLocalError('');
        } catch (error) { setLocalError(error.message); }
      };
      const startEdit = (stage) => { setEditingId(stage.id); setEditTitle(stage.title); setEditNote(stage.note || ''); setEditApprovers(stage.approvers.map((a) => a.sessionId)); setLocalError(''); };
      const saveEdit = async (stage) => {
        if (!editTitle.trim()) { setLocalError('阶段标题不能为空。'); return; }
        try { await run({ action: 'stage.save', workspaceId: ws.id, id: stage.id, title: editTitle, note: editNote, approvers: editApprovers }); setEditingId(null); setLocalError(''); }
        catch (error) { setLocalError(error.message); }
      };
      const toggle = async (stage) => {
        try { await run({ action: 'stage.check', workspaceId: ws.id, id: stage.id, done: stage.status !== 'done' }); }
        catch (error) { setLocalError(error.message); }
      };
      const remove = async (stage) => {
        if (!window.confirm('移除阶段“' + stage.title + '”？')) return;
        try { await run({ action: 'stage.delete', workspaceId: ws.id, id: stage.id }); }
        catch (error) { setLocalError(error.message); }
      };
      return h('section', { className: 'gm-card' },
        h('div', { className: 'gm-card-head' },
          h('div', null, h('h2', null, '项目阶段总览', h('span', { className: 'gm-tag', style: { marginLeft: 8 } }, '不是待办本')), h('p', { className: 'gm-hint', style: { margin: '4px 0 0' } }, '这里只是项目进度的阶段概览，不带时间、不设提醒。每个阶段可指定审批人会话；只有被指定的会话能打勾（或重新打开）。')),
          h('button', { className: 'gm-btn', disabled: busy, onClick: () => setShowAdd((value) => !value) }, showAdd ? '收起新增' : '＋ 新增阶段')),
        localError ? h('div', { className: 'gm-banner error', role: 'alert' }, localError) : null,
        showAdd ? h('div', { className: 'gm-entry', style: { marginBottom: 10 } },
          h('input', { className: 'gm-input', placeholder: '阶段标题，例如 P1 框架搭建', value: newTitle, onChange: (e) => setNewTitle(e.target.value) }),
          h('textarea', { className: 'gm-input', rows: 2, style: { marginTop: 8 }, placeholder: '一句补充说明（可选）', value: newNote, onChange: (e) => setNewNote(e.target.value) }),
          h('div', { style: { marginTop: 8 } }, h('h3', null, '审批人会话'), h(ApproverPicker, { sessions: ws.sessions, value: newApprovers, onChange: setNewApprovers })),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end', marginTop: 8 } }, h('button', { className: 'gm-btn gm-btn-primary', disabled: busy, onClick: () => void add() }, '添加阶段'))) : null,
        (ws.stages && ws.stages.length) ? ws.stages.map((stage) => editingId === stage.id
          ? h('div', { className: 'gm-entry', key: stage.id, style: { marginBottom: 8 } },
            h('input', { className: 'gm-input', value: editTitle, onChange: (e) => setEditTitle(e.target.value) }),
            h('textarea', { className: 'gm-input', rows: 2, style: { marginTop: 8 }, placeholder: '补充说明（可选）', value: editNote, onChange: (e) => setEditNote(e.target.value) }),
            h('div', { style: { marginTop: 8 } }, h('h3', null, '审批人会话'), h(ApproverPicker, { sessions: ws.sessions, value: editApprovers, onChange: setEditApprovers })),
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 4, marginTop: 8 } },
              h('button', { className: 'gm-btn', disabled: busy, onClick: () => setEditingId(null) }, '取消'),
              h('button', { className: 'gm-btn gm-btn-primary', disabled: busy, onClick: () => void saveEdit(stage) }, '保存')))
          : h('div', { className: 'gm-stage', key: stage.id },
            h('button', { className: 'gm-stage-check', role: 'checkbox', 'aria-checked': stage.status === 'done', 'aria-label': (stage.status === 'done' ? '重新打开' : '标记完成') + '阶段 ' + stage.title, disabled: busy, onClick: () => void toggle(stage) }, stage.status === 'done' ? '✓' : ''),
            h('div', { className: 'gm-stage-body' },
              h('div', { className: 'gm-stage-title ' + (stage.status === 'done' ? 'done' : '') }, stage.title),
              stage.note ? h('p', { className: 'gm-stage-note' }, stage.note) : null,
              h('div', { className: 'gm-stage-meta' },
                h('span', null, stage.approvers.length ? '审批人：' + stage.approvers.map((a) => '[' + (a.title || a.sessionId) + ']').join('、') : '未指定审批人（同工作区会话均可打勾）'),
                stage.status === 'done' ? h('span', null, '完成：' + sourceText(stage.doneBy) + ' · ' + fmtTime(stage.doneAt)) : null,
                h('span', { className: 'gm-entry-actions' },
                  h('button', { className: 'gm-btn gm-btn-ghost', disabled: busy, onClick: () => startEdit(stage) }, '编辑'),
                  h('button', { className: 'gm-btn gm-btn-ghost gm-btn-danger', disabled: busy, onClick: () => void remove(stage) }, '移除'))))))
          : h('p', { className: 'gm-empty' }, '还没有阶段。把长期项目分成几段，让协作的会话知道当前进度。'));
    }

    function WorkspacePanel({ data, run, busy }) {
      const [selectedId, setSelectedId] = useState(null);
      useEffect(() => {
        if (!data.workspaces.length) { if (selectedId !== null) setSelectedId(null); return; }
        if (!selectedId || !data.workspaces.some((ws) => ws.id === selectedId)) setSelectedId(data.workspaces[0].id);
      }, [data.workspaces, selectedId]);
      const ws = data.workspaces.find((item) => item.id === selectedId) || data.workspaces[0];
      if (!ws) return h('section', { className: 'gm-card' }, h('h2', null, '工作区'), h('p', { className: 'gm-empty' }, '还没有可用的工作区。在 DSH 里创建或打开一个工作区后再回来。'));
      const patchPermission = async (patch) => { try { await run({ action: 'workspace.permissions', workspaceId: ws.id, permissions: { ...ws.permissions, ...patch } }); } catch (error) { /* surfaced by the page */ } };
      const toggleEnabled = async (enabled) => { try { await run({ action: 'workspace.enabled', workspaceId: ws.id, enabled }); } catch (error) { /* surfaced by the page */ } };
      const perms = [
        ['readGlobal', '读全局', '读取全局项目与全局印象'],
        ['writeGlobal', '写全局', '更新全局项目与全局印象'],
        ['readOthers', '读其他工作区', '允许查看其他工作区的独立记忆'],
        ['writeOthers', '写其他工作区', '允许改动其他工作区的独立记忆'],
      ];
      return h('div', { className: 'gm-ws-layout' },
        h('aside', { className: 'gm-card', style: { padding: 10 } },
          h('div', { className: 'gm-hint', style: { padding: '0 6px 8px', margin: 0 } }, '工作区 ' + data.workspaces.length + ' 个'),
          h('div', { className: 'gm-ws-list' }, data.workspaces.map((item) => h('button', { key: item.id, className: 'gm-ws-item', 'aria-current': item.id === ws.id ? 'true' : 'false', onClick: () => setSelectedId(item.id) },
            h('div', { className: 'gm-ws-name' }, h('span', { className: 'gm-dot ' + (item.enabled ? 'on' : '') }), item.name),
            h('div', { className: 'gm-ws-path', title: item.path }, item.path || item.id),
            h('div', { className: 'gm-ws-counts' }, item.memories.length + ' 条结论 · ' + item.stages.length + ' 个阶段' + (item.pending.length ? ' · ' + item.pending.length + ' 条待注入' : '')))))),
        h('div', { style: { minWidth: 0 } },
          h('section', { className: 'gm-card' },
            h('div', { className: 'gm-card-head' },
              h('div', null, h('h2', null, ws.name), h('p', { className: 'gm-hint', style: { margin: '4px 0 0', overflowWrap: 'anywhere' } }, ws.path || ws.id)),
              h('span', { className: 'gm-tag' }, ws.enabled ? '参与共享' : '已停用')),
            h('label', { className: 'gm-perm', style: { padding: '2px 0 10px', borderBottom: '1px solid var(--dsw-alias-border-l1)', marginBottom: 10 } },
              h('input', { type: 'checkbox', checked: ws.enabled, onChange: (e) => void toggleEnabled(e.target.checked), 'aria-label': '参与共享记忆' }),
              h('span', null, h('strong', null, '参与共享记忆'), h('small', null, '关闭后，这个工作区的会话不读也不写这里的记忆，不会收到提醒。Aurabot 的 QQ 私聊工作区默认关闭。'))),
            h('div', { className: 'gm-perm-grid' }, perms.map(([key, label, detail]) => h('label', { key, className: 'gm-perm' },
              h('input', { type: 'checkbox', checked: Boolean(ws.permissions[key]), disabled: !ws.enabled, onChange: (e) => void patchPermission({ [key]: e.target.checked }), 'aria-label': label }),
              h('span', null, label, h('small', null, detail))))),
            h('details', { className: 'gm-details' },
              h('summary', null, '会话（' + (ws.sessions ? ws.sessions.length : 0) + '）'),
              (ws.sessions && ws.sessions.length) ? h('ul', { className: 'gm-sessions' }, ws.sessions.map((session) => h('li', { key: session.id },
                h('span', { className: 'gm-dot ' + (session.live ? 'on' : '') }), h('span', null, '[' + (session.title || session.id) + ']'), h('span', { className: 'gm-muted', style: { fontSize: 11 } }, session.id.slice(0, 12))))) : h('p', { className: 'gm-empty' }, '还没有会话。'))),
          h('section', { className: 'gm-card' },
            h('h2', null, '等待注入区', h('span', { className: 'gm-tag', style: { marginLeft: 8 } }, ws.pending.length + ' 条')),
            h('p', { className: 'gm-hint' }, '本工作区其他会话的新改动先排在这里，按时间顺序进入成员的下一轮对话；注入一次后就清空。其他工作区看不到，也不能修改这个队列。'),
            ws.pending.length ? h('div', { className: 'gm-list' }, ws.pending.slice(-12).map((item) => h('div', { className: 'gm-queue-item', key: item.seq },
              h('span', { className: 'gm-queue-seq' }, '#' + item.seq),
              h('div', null, h('div', null, sourceText(item.source) + '：' + item.summary), h('div', { className: 'gm-muted', style: { fontSize: 11.5 } }, fmtTime(item.at)))))) : h('p', { className: 'gm-empty' }, '当前没有待注入改动。')),
          h(EntryList, { title: '工作区结论', hint: '默认最多 ' + data.settings.workspaceMaxChars + ' 字；这里只放可复用的结论、进度和改动方法，不放原始聊天或流水账。', entries: ws.memories, scope: 'workspace', workspaceId: ws.id, maxChars: data.settings.workspaceMaxChars, run, busy, withKind: true, emptyText: '这个工作区还没有结论。' }),
          h(StageList, { ws, run, busy })));
    }

    function SettingsPanel({ data, run, busy }) {
      const [globalMax, setGlobalMax] = useState(String(data.settings.globalMaxChars));
      const [workspaceMax, setWorkspaceMax] = useState(String(data.settings.workspaceMaxChars));
      const [ratio, setRatio] = useState(String(data.settings.compactionRemindRatio));
      const [localError, setLocalError] = useState('');
      const [saved, setSaved] = useState(false);
      const save = async () => {
        const g = Number(globalMax), w = Number(workspaceMax), r = Number(ratio);
        if (!Number.isInteger(g) || g < 20 || g > 2000) { setLocalError('全局上限需为 20–2000 的整数。'); return; }
        if (!Number.isInteger(w) || w < 20 || w > 10000) { setLocalError('工作区上限需为 20–10000 的整数。'); return; }
        if (!Number.isFinite(r) || r < 0.3 || r > 0.95) { setLocalError('压缩提醒阈值需在 0.30–0.95 之间。'); return; }
        try { await run({ action: 'settings.update', settings: { globalMaxChars: g, workspaceMaxChars: w, compactionRemindRatio: r } }); setLocalError(''); setSaved(true); window.setTimeout(() => setSaved(false), 2200); }
        catch (error) { setLocalError(error.message); }
      };
      return h(React.Fragment, null,
        h('section', { className: 'gm-card' },
          h('h2', null, '记忆设置'),
          h('p', { className: 'gm-hint' }, '长度限制只影响之后的新增和改写，不会截断已经存在的记忆。默认继承我们约定的 120 / 400 字。'),
          localError ? h('div', { className: 'gm-banner error', role: 'alert' }, localError) : null,
          saved ? h('div', { className: 'gm-banner ok', role: 'status' }, '设置已保存。') : null,
          h('div', { className: 'gm-settings-row' },
            h('label', { htmlFor: 'gm-global-max' }, '全局记忆字数上限', h('small', null, '每条一句话；默认 120，范围 20–2000')),
            h('div', null, h('input', { id: 'gm-global-max', className: 'gm-input', type: 'number', min: 20, max: 2000, value: globalMax, onChange: (e) => setGlobalMax(e.target.value) }))),
          h('div', { className: 'gm-settings-row' },
            h('label', { htmlFor: 'gm-workspace-max' }, '工作区记忆字数上限', h('small', null, '允许更长的结论；默认 400，范围 20–10000')),
            h('div', null, h('input', { id: 'gm-workspace-max', className: 'gm-input', type: 'number', min: 20, max: 10000, value: workspaceMax, onChange: (e) => setWorkspaceMax(e.target.value) }))),
          h('div', { className: 'gm-settings-row' },
            h('label', { htmlFor: 'gm-ratio' }, '压缩阈值提醒比例', h('small', null, '上下文用量接近该比例时提示模型考虑出卡；默认 0.60')),
            h('div', null, h('input', { id: 'gm-ratio', className: 'gm-input', type: 'number', min: 0.3, max: 0.95, step: 0.05, value: ratio, onChange: (e) => setRatio(e.target.value) }))),
          h('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, h('button', { className: 'gm-btn gm-btn-primary', disabled: busy, onClick: () => void save() }, '保存设置'))),
        h('section', { className: 'gm-card' },
          h('h2', null, '数据与注入'),
          h('p', { className: 'gm-hint' }, '所有全局记忆、工作区独立记忆、阶段和等待注入队列都在同一个 JSON 文件里，由 DSH 进程原子写入。插件卸载不会删除它。'),
          h('div', { className: 'gm-code' }, data.file),
          h('p', { className: 'gm-hint', style: { margin: '10px 0 0' } }, '压缩后简报、改动队列和压缩阈值提示都只在会话的下一轮注入一次；平时不常驻上下文。斜线命令 /memory 可查看摘要，/memory organize 可让当前会话提出整理建议。')));
    }

    function MemoryPage() {
      const [data, setData] = useState(null);
      const [tab, setTab] = useState('overview');
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const [loading, setLoading] = useState(true);
      // 只有最后一次请求可以更新页面：动作提交期间到达的旧轮询结果必须丢弃，
      // 否则新增后会被旧快照覆盖，看起来像“点了没反应”。同一时刻也只允许一个读取在途。
      const seqRef = useRef(0);
      const loadingRef = useRef(false);
      const busyRef = useRef(false);
      const load = async () => {
        if (busyRef.current || loadingRef.current) return;
        loadingRef.current = true;
        const seq = ++seqRef.current;
        try {
          const next = await readState();
          if (seq === seqRef.current && !busyRef.current) { setData(next); setError(''); }
        } catch (err) {
          if (seq === seqRef.current && !busyRef.current) setError(err.message || '读取记忆失败');
        } finally {
          loadingRef.current = false;
          setLoading(false);
        }
      };
      useEffect(() => {
        void load();
        const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 10000);
        return () => window.clearInterval(timer);
      }, []);
      const run = async (payload) => {
        busyRef.current = true;
        seqRef.current += 1;
        setBusy(true);
        try {
          const result = await postAction(payload);
          if (result.state) setData(result.state);
          setError('');
          return result;
        } catch (err) { setError(err.message || '操作失败'); throw err; }
        finally { busyRef.current = false; setBusy(false); }
      };
      const tabs = [['overview', '全局记忆'], ['workspace', '工作区'], ['settings', '设置']];
      const pending = data ? data.workspaces.reduce((sum, ws) => sum + (ws.pending ? ws.pending.length : 0), 0) : 0;
      return h('div', { className: 'gm-page' },
        h('style', null, CSS_TEXT),
        h('div', { className: 'gm-wrap' },
          h('div', { className: 'gm-head' },
            h('div', null, h('h1', null, '全局记忆'), h('p', { className: 'gm-sub' }, '会话保留各自上下文；这里只保存可复用的结论。点侧栏「全局记忆」随时回来。全局项目与印象共享给已启用工作区，工作区自己的结论、阶段和待注入队列彼此独立。')),
            h('button', { className: 'gm-btn', disabled: busy, onClick: () => void load() }, '刷新')),
          error ? h('div', { className: 'gm-banner error', role: 'alert' }, error) : null,
          loading && !data ? h('div', { className: 'gm-load' }, '正在读取记忆…') : null,
          data ? h(React.Fragment, null,
            h('div', { className: 'gm-tabs', role: 'tablist' }, tabs.map(([id, label]) => h('button', { key: id, className: 'gm-tab', role: 'tab', 'aria-selected': tab === id ? 'true' : 'false', onClick: () => setTab(id) }, label))),
            tab === 'overview' ? h(React.Fragment, null,
              h('div', { className: 'gm-stats' },
                h('div', { className: 'gm-stat' }, h('strong', null, data.global.projects.length), h('span', null, '全局项目')),
                h('div', { className: 'gm-stat' }, h('strong', null, data.global.impressions.length), h('span', null, '全局印象')),
                h('div', { className: 'gm-stat' }, h('strong', null, data.workspaces.filter((ws) => ws.enabled).length + ' / ' + data.workspaces.length), h('span', null, '参与共享的工作区')),
                h('div', { className: 'gm-stat' }, h('strong', null, pending), h('span', null, '等待注入的改动'))),
              h(GlobalMemory, { data, run, busy })) : null,
            tab === 'workspace' ? h(WorkspacePanel, { data, run, busy }) : null,
            tab === 'settings' ? h(SettingsPanel, { data, run, busy }) : null
          ) : null
        ));
    }

    function MemoryIcon({ size }) {
      const s = size || 16;
      return h('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', style: { display: 'block', flex: 'none' } },
        h('path', { d: 'M6.5 4.5h10a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-10a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2Z' }),
        h('path', { d: 'M8 8.5h7M8 12h7M8 15.5h4.5' }));
    }

    function ProposalCardInner(props) {
      const initial = (props.proposal.details && Array.isArray(props.proposal.details.items)) ? props.proposal.details.items : [];
      const [items, setItems] = useState(() => initial.map((item) => ({ target: item.target || 'workspace', kind: item.kind || 'note', text: item.text || '', ...(item.workspaceId ? { workspaceId: item.workspaceId } : {}) })));
      const [busy, setBusy] = useState(false);
      const [error, setError] = useState('');
      const [phase, setPhase] = useState(props.decision && props.decision.phase ? props.decision.phase : 'open');
      const [count, setCount] = useState(props.decision && props.decision.data && props.decision.data.count ? props.decision.data.count : 0);
      if (phase === 'saved') {
        return h('div', { className: 'gm-card-proposal' }, props.summary, h('div', { className: 'gm-banner ok', role: 'status' }, '已记住 ' + (count || items.length) + ' 条。之后可以在侧栏「全局记忆」里继续编辑。'));
      }
      if (phase === 'dismissed') {
        return h('div', { className: 'gm-card-proposal' }, props.summary, h('p', { className: 'gm-hint', style: { margin: 0 } }, '这次没有记住。'));
      }
      const update = (index, patch) => setItems((current) => current.map((item, i) => i === index ? { ...item, ...patch } : item));
      const remove = (index) => setItems((current) => current.filter((_, i) => i !== index));
      const add = () => { if (items.length < 4) setItems((current) => [...current, { target: 'workspace', kind: 'note', text: '' }]); };
      const remember = async () => {
        if (!items.length || items.some((item) => !String(item.text || '').trim())) { setError('每条内容都不能为空；不需要的条目可以先移除。'); return; }
        setBusy(true); setError('');
        try {
          const result = await props.act('remember', { items });
          if (!result) setError('没有收到回复；请刷新后再查看是否已经记住。');
          else if (result.status === 'refused' || result.status === 'unconfirmed') setError(result.reason || '这次没有保存，请到页面手动编辑。');
          else if (result.status === 'settled') { setPhase(result.decision.phase); setCount(result.decision.data && result.decision.data.count ? result.decision.data.count : items.length); }
        } catch (err) { setError('连接中断，未确认保存；请刷新后再查看。'); }
        finally { setBusy(false); }
      };
      const dismiss = async () => {
        setBusy(true); setError('');
        try { const result = await props.act('dismiss'); if (result && (result.status === 'settled' || result.status === 'accepted')) setPhase((result.decision && result.decision.phase) || 'dismissed'); else setPhase('dismissed'); }
        catch (err) { setError('暂时无法记录忽略，请稍后再点。'); }
        finally { setBusy(false); }
      };
      return h('div', { className: 'gm-card-proposal' },
        props.summary,
        items.map((item, index) => h('div', { className: 'gm-proposal-item', key: index },
          h('div', { className: 'gm-proposal-top' },
            h('select', { className: 'gm-select', value: item.target, onChange: (e) => update(index, { target: e.target.value, ...(e.target.value === 'workspace' ? {} : { workspaceId: undefined }) }), 'aria-label': '记忆范围' }, TARGETS.map(([value, label]) => h('option', { key: value, value }, label))),
            item.target === 'workspace' ? h('select', { className: 'gm-select', value: item.kind, onChange: (e) => update(index, { kind: e.target.value }), 'aria-label': '工作区记忆类型' }, KINDS.map(([value, label]) => h('option', { key: value, value }, label))) : null,
            items.length > 1 ? h('button', { className: 'gm-btn gm-btn-ghost gm-btn-danger', disabled: busy, onClick: () => remove(index) }, '移除') : null),
          h('textarea', { className: 'gm-input', rows: 2, value: item.text, onChange: (e) => update(index, { text: e.target.value }), 'aria-label': '记忆内容' }),
          h('div', { className: 'gm-counter' }, charCount(item.text) + ' 字' + (item.target === 'workspace' ? '（更长的工作区结论）' : '（一句话全局记忆）')))),
        error ? h('div', { className: 'gm-banner error', role: 'alert' }, error) : null,
        h('div', { className: 'gm-proposal-actions' },
          items.length < 4 ? h('button', { className: 'gm-btn gm-btn-ghost', disabled: busy, onClick: add }, '＋ 再加一条') : null,
          h('span', { style: { flex: 1 } }),
          h('button', { className: 'gm-btn gm-btn-ghost', disabled: busy, onClick: () => void dismiss() }, '暂不'),
          h('button', { className: 'gm-btn gm-btn-primary', disabled: busy, onClick: () => void remember() }, busy ? '保存中…' : '记住')));
    }

    function ProposalCardBody(props) {
      const details = props.proposal && props.proposal.details;
      if (!details || !Array.isArray(details.items) || details.items.length < 1) return props.fallback;
      return h(ProposalCardInner, props);
    }

    // ===================== 对话内 global_collab_confirm 卡（P4-Fix） =====================
    const COLLAB_CONFIRM_ACTION = 'global_collab_confirm';
    function collabCardTime(value) {
      if (!value) return '';
      const t = Date.parse(value);
      if (!Number.isFinite(t)) return '';
      try { return new Date(t).toLocaleString('zh-CN', { hour12: false }); } catch { return String(value); }
    }
    function CollabConfirmCardBody(props) {
      const details = (props.proposal && props.proposal.details) || {};
      const requestId = typeof details.requestId === 'string' ? details.requestId.trim() : '';
      if (!requestId) return props.fallback;
      const [phase, setPhase] = useState(props.decision && props.decision.phase ? props.decision.phase : 'open');
      const [note, setNote] = useState(props.decision && props.decision.data && props.decision.data.status ? String(props.decision.data.status) : '');
      const [busy, setBusy] = useState(false);
      const [locked, setLocked] = useState(false);
      const [error, setError] = useState('');
      const actionLock = useRef(false);
      const act = async (verb) => {
        if (actionLock.current || busy || locked || phase !== 'open') return;
        actionLock.current = true;
        setBusy(true); setError('');
        try {
          const result = await props.act(verb, { requestId });
          if (!result) { setError('没有收到回复；请刷新后查看线程状态。'); return; }
          if (result.status === 'refused' || result.status === 'unconfirmed') {
            setError('不可操作：' + (result.reason || '当前状态不允许该操作。'));
            if (verb !== 'dismiss') setLocked(true);
            return;
          }
          if (result.status === 'settled' || result.status === 'accepted') {
            const decision = result.decision || {};
            setPhase(decision.phase || (verb === 'dismiss' ? 'dismissed' : verb === 'confirm' ? 'confirmed' : 'rejected'));
            if (decision.data && decision.data.status) setNote(String(decision.data.status));
          } else {
            setError('操作结果未确认；请刷新后查看线程状态。');
          }
        } catch (err) {
          setError('连接中断，未确认操作；请刷新后查看线程状态。');
        } finally { actionLock.current = false; setBusy(false); }
      };
      if (phase === 'confirmed') return h('div', { className: 'gm-card-proposal' }, props.summary, h('div', { className: 'gm-banner ok', role: 'status' }, '已同意发送；请求已转入发送流程' + (note ? '（线程状态：' + note + '）' : '') + '。后续以「全局协作」页线程状态为准。'));
      if (phase === 'rejected') return h('div', { className: 'gm-card-proposal' }, props.summary, h('div', { className: 'gm-banner error', role: 'status' }, '已拒绝；请求不会发送给目标会话' + (note ? '（线程状态：' + note + '）' : '') + '。'));
      if (phase === 'dismissed') return h('div', { className: 'gm-card-proposal' }, props.summary, h('p', { className: 'gm-hint', style: { margin: 0 } }, '已暂不需要：这不是拒绝，请求尚未发送，线程仍在待确认；可到「全局协作 → 跨会话日志 → 待确认」处理。'));
      const timeoutText = [details.confirmPromptAt ? '确认截止：' + collabCardTime(details.confirmPromptAt) : '', details.expiresAt ? '最终超时：' + collabCardTime(details.expiresAt) : ''].filter(Boolean).join(' · ');
      return h('div', { className: 'gm-card-proposal' },
        props.summary,
        h('div', { className: 'gm-proposal-item' },
          details.requestTitle ? h('div', null, h('strong', null, '请求：'), details.requestTitle) : null,
          details.requestBrief ? h('div', null, h('strong', null, '说明：'), details.requestBrief) : null,
          details.targetLabel ? h('div', null, h('strong', null, '目标：'), details.targetLabel) : null,
          details.ownerQuote ? h('div', null, h('strong', null, '主人原话：'), details.ownerQuote) : null,
          details.reason ? h('div', null, h('strong', null, '待确认原因：'), details.reason) : null,
          timeoutText ? h('div', { className: 'gm-hint', style: { margin: '4px 0 0' } }, timeoutText) : null),
        error ? h('div', { className: 'gm-banner error', role: 'alert' }, error) : null,
        h('div', { className: 'gm-proposal-actions' },
          h('button', { className: 'gm-btn gm-btn-ghost', disabled: busy || locked, onClick: () => void act('dismiss') }, '暂不需要'),
          h('button', { className: 'gm-btn gm-btn-ghost gm-btn-danger', disabled: busy || locked, onClick: () => void act('reject') }, '拒绝'),
          h('button', { className: 'gm-btn gm-btn-primary', disabled: busy || locked, onClick: () => void act('confirm') }, busy ? '处理中…' : '同意发送')));
    }

    // ===================== P3 全局协作管理页 =====================
    let collabPageCtx = null;
    const COLLAB_WS_STORAGE_KEY = 'dsh.globalCollab.ws';
    const COLLAB_STATUS_LABEL = { pending_confirm: '待确认', confirm_timeout: '确认超时', pending: '待投递', delivered: '已送达', in_progress: '进行中', waiting: '等待补充', completed: '已完成', failed: '失败', cancelled: '已取消', expired: '已过期' };
    const COLLAB_STATUS_FILTERS = [['all', '全部状态'], ['needConfirm', '待确认'], ['active', '进行中'], ['completed', '已完成'], ['failed', '失败'], ['cancelled', '已取消'], ['expired', '已过期']];
    const COLLAB_PERMISSION_META = [
      ['sameWorkspace', '同工作区协作', '默认开：本工作区会话之间可以派活。'],
      ['crossWorkspace', '跨工作区协作', '默认关：仅发起权，需要时逐工作区手动开。'],
      ['idleWake', '空闲时被唤醒', '默认开：开启后目标空闲时用 followup 唤醒；关闭则 inject 等下一自然轮。'],
      ['confirmIrreversible', '不可逆动作需确认', '默认开：提示目标先征得主人确认；不代替 DSH 原生询问。'],
    ];
    const COLLAB_CSS = [
      '.gc-page { height: 100%; min-height: 0; display: flex; flex-direction: column; padding: calc(var(--dsh-frame-top-clearance, 0px) + 18px) 24px 20px; box-sizing: border-box; color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base); font-size: 14px; overflow: hidden; }',
      '.gc-head { display: flex; justify-content: space-between; gap: 12px; align-items: flex-start; margin-bottom: 10px; }',
      '.gc-head h1 { margin: 0 0 3px; font-size: 22px; } .gc-head p { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12.5px; }',
      '.gc-banners { display: flex; flex-wrap: wrap; gap: 6px; border-bottom: 1px solid var(--dsw-alias-border-l1); padding-bottom: 8px; }',
      '.gc-bannerbtn { appearance: none; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 13px; padding: 6px 11px; cursor: pointer; }',
      '.gc-bannerbtn[aria-pressed="true"] { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); color: var(--dsw-alias-label-primary); font-weight: 600; }',
      '.gc-bannerbtn:focus-visible, .gc-btn:focus-visible, .gc-row:focus-visible, .gc-ws:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }',
      '.gc-layout { flex: 1; min-height: 0; display: grid; grid-template-columns: 250px minmax(0, 1fr); gap: 14px; padding-top: 12px; }',
      '.gc-side { min-height: 0; overflow-y: auto; border: 1px solid var(--dsw-alias-border-l1); border-radius: 12px; padding: 8px; background: var(--dsw-alias-bg-layer-1); }',
      '.gc-main { min-height: 0; overflow-y: auto; padding-right: 2px; }',
      '.gc-side-head { display: flex; justify-content: space-between; align-items: center; color: var(--dsw-alias-label-secondary); font-size: 12px; padding: 2px 4px 6px; }',
      '.gc-ws { display: block; width: 100%; text-align: left; appearance: none; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary); padding: 8px 9px; font: inherit; cursor: pointer; margin-bottom: 4px; box-sizing: border-box; }',
      '.gc-ws[aria-current="true"] { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); } .gc-ws:hover { background: var(--dsw-alias-bg-layer-2); }',
      '.gc-ws-name { font-weight: 600; overflow-wrap: anywhere; } .gc-ws-path { color: var(--dsw-alias-label-secondary); font-size: 11.5px; overflow-wrap: anywhere; }',
      '.gc-ws-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 4px; } .gc-badge { display: inline-block; border-radius: 999px; padding: 1px 7px; font-size: 11px; background: var(--dsw-alias-bg-layer-2); border: 1px solid var(--dsw-alias-border-l1); }',
      '.gc-badge.warn { color: var(--dsw-alias-state-warning-primary, #9a6700); } .gc-card { border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; background: var(--dsw-alias-bg-layer-1); }',
      '.gc-card h2 { margin: 0 0 6px; font-size: 15px; } .gc-hint { color: var(--dsw-alias-label-secondary); font-size: 12px; margin: 0 0 8px; } .gc-actions { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }',
      '.gc-btn { appearance: none; border: 1px solid var(--dsw-alias-border-l2); background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); height: 28px; padding: 0 9px; border-radius: 7px; font: inherit; font-size: 12.5px; cursor: pointer; }',
      '.gc-btn:disabled { opacity: .45; cursor: default; } .gc-btn.danger { color: var(--dsw-alias-state-error-primary); }',
      '.gc-notice { border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; padding: 6px 10px; margin: 6px 0; font-size: 12.5px; } .gc-notice.warn { color: var(--dsw-alias-state-warning-primary, #9a6700); }',
      '.gc-filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-bottom: 8px; } .gc-filters select { width: auto; min-width: 100px; }',
      '.gc-row { display: flex; align-items: center; gap: 8px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; padding: 7px 9px; margin-bottom: 5px; cursor: pointer; flex-wrap: wrap; } .gc-row:hover { background: var(--dsw-alias-bg-layer-2); }',
      '.gc-row-title { font-weight: 600; overflow-wrap: anywhere; } .gc-row-meta { color: var(--dsw-alias-label-secondary); font-size: 12px; overflow-wrap: anywhere; } .gc-detail { border-left: 2px solid var(--dsw-alias-border-l2); padding: 6px 10px; margin: 2px 0 10px; }',
      '.gc-pre { white-space: pre-wrap; overflow-wrap: anywhere; margin: 4px 0; font-size: 12.5px; } .gc-mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; overflow-wrap: anywhere; }',
      '.gc-timeline { list-style: none; padding: 0; margin: 4px 0; } .gc-timeline li { padding: 3px 0; border-bottom: 1px dashed var(--dsw-alias-border-l1); font-size: 12.5px; overflow-wrap: anywhere; }',
      '.gc-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 4px 14px; } .gc-perm-row { display: flex; gap: 6px; align-items: flex-start; padding: 4px 0; } .gc-perm-row small { display: block; color: var(--dsw-alias-label-secondary); font-size: 11.5px; }',
      '.gc-wc { border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; padding: 7px 9px; margin-bottom: 8px; font-size: 12.5px; } .gc-wc button { text-align: left; }',
      '.gc-mobile-toggle { display: none; } @media (max-width: 720px) { .gc-layout { grid-template-columns: 1fr; } .gc-side { display: none; max-height: 42vh; } .gc-side.open { display: block; } .gc-mobile-toggle { display: inline-block; } .gc-grid { grid-template-columns: 1fr; } }',
    ];

    async function collabGetApi(pathname) {
      const res = await fetch(pathname, { cache: 'no-store' });
      const data = await res.json().catch(() => ({ ok: false, error: { message: '接口返回无法解析（HTTP ' + res.status + '）' } }));
      if (!data.ok) { const e = new Error((data.error && data.error.message) || data.message || ('读取失败（HTTP ' + res.status + '）')); e.code = data.error && data.error.code; throw e; }
      return data;
    }
    async function collabPostApi(pathname, body) {
      const res = await fetch(pathname, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
      const data = await res.json().catch(() => ({ ok: false, error: { message: '接口返回无法解析（HTTP ' + res.status + '）' } }));
      if (!data.ok) { const e = new Error((data.error && data.error.message) || data.message || ('操作失败（HTTP ' + res.status + '）')); e.code = data.error && data.error.code; throw e; }
      return data;
    }
    function collabShort(id) { const x = String(id || ''); return (x.startsWith('session-') ? x.slice(8) : x).slice(0, 8); }
    function collabNowLabel(p, mem) {
      if (!p || !mem) return '';
      for (const ws of mem.workspaces || []) for (const sess of ws.sessions || []) if (sess.id === p.sessionId) return '[' + (sess.title || '未命名会话') + ' · ' + collabShort(p.sessionId) + '] @ 工作区「' + (ws.name || '') + '」';
      return p.labelAtSend || '';
    }

    function CollabPage() {
      const [mem, setMem] = useState(null);
      const [col, setCol] = useState(null);
      const [wsId, setWsId] = useState(() => { try { return window.localStorage.getItem(COLLAB_WS_STORAGE_KEY) || null; } catch { return null; } });
      const [tab, setTab] = useState('memory');
      const [settingsOpen, setSettingsOpen] = useState(false);
      const [expanded, setExpanded] = useState({});
      const [filter, setFilter] = useState({ status: 'all', scope: 'all', confirmOnly: false });
      const [recycleFilter, setRecycleFilter] = useState('all');
      const [recycleConfirm, setRecycleConfirm] = useState(null);
      const [wcOpen, setWcOpen] = useState(false);
      const [notice, setNotice] = useState('');
      const [warn, setWarn] = useState('');
      const [error, setError] = useState('');
      const [busy, setBusy] = useState(false);
      const [loading, setLoading] = useState(true);
      const [mobileOpen, setMobileOpen] = useState(false);
      const seqRef = useRef(0);
      const loadingRef = useRef(false);
      const busyRef = useRef(false);

      async function collabFetchAll(targetWs) {
        const memNext = await readState();
        const fallbackWs = (memNext.workspaces[0] && memNext.workspaces[0].id) || '';
        const requestedWs = (targetWs && memNext.workspaceAliases && memNext.workspaceAliases[targetWs]) ? memNext.workspaceAliases[targetWs] : targetWs;
        const chosen = (requestedWs && memNext.workspaces.some((w) => w.id === requestedWs)) ? requestedWs : fallbackWs;
        const [st, lg, rc] = await Promise.all([
          collabGetApi('/global-collab/api/state' + (chosen ? '?workspaceId=' + encodeURIComponent(chosen) : '')),
          collabGetApi('/global-collab/api/logs'),
          collabGetApi('/global-collab/api/recycle'),
        ]);
        return { mem: memNext, col: { state: st.state, logs: lg.logs, recycle: rc }, ws: chosen };
      }
      async function collabReloadAfterWrite(targetWs) {
        try {
          const d = await collabFetchAll(targetWs || wsId || '');
          setMem(d.mem); setCol(d.col); if (d.ws && d.ws !== wsId) setWsId(d.ws);
        } catch (e) { setWarn('写入后刷新失败：' + (e.message || e)); }
      }
      const load = async () => {
        if (busyRef.current || loadingRef.current) return;
        loadingRef.current = true;
        const seq = ++seqRef.current;
        try {
          const d = await collabFetchAll(wsId || '');
          if (seq === seqRef.current && !busyRef.current) { setMem(d.mem); setCol(d.col); if (d.ws && d.ws !== wsId) setWsId(d.ws); setError(''); setWarn(''); }
        } catch (err) {
          if (seq === seqRef.current && !busyRef.current) {
            if (!mem) setError((err.message || '读取全局协作失败') + (err.code === 'STORE_DAMAGED' ? '（数据文件损坏，已保留副本，未覆盖）' : ''));
            else setWarn('刷新失败，保留上次数据：' + (err.message || err));
          }
        } finally { loadingRef.current = false; setLoading(false); }
      };
      useEffect(() => { void load(); const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 10000); return () => window.clearInterval(timer); }, [wsId]);
      useEffect(() => { if (!wsId) return; try { window.localStorage.setItem(COLLAB_WS_STORAGE_KEY, wsId); } catch { /* localStorage optional */ } }, [wsId]);

      const memoryRun = async (payload) => {
        busyRef.current = true; seqRef.current += 1; setBusy(true);
        try {
          const result = await postAction(payload);
          if (result.state) setMem(result.state);
          setWarn('');
          return result;
        } catch (err) { setWarn(err.message || '操作失败'); throw err; }
        finally { busyRef.current = false; setBusy(false); }
      };
      const act = async (requestId, verb) => {
        busyRef.current = true; seqRef.current += 1; setBusy(true); setNotice('');
        try {
          const paths = { confirm: 'confirm', reject: 'reject', cancel: 'cancel', retry: 'retry' };
          const data = await collabPostApi('/global-collab/api/requests/' + encodeURIComponent(requestId) + '/' + (paths[verb] || verb), {});
          setNotice(verb === 'confirm' ? '已同意发送。' : verb === 'reject' ? '已拒绝。' : verb === 'cancel' ? '已取消。' : '已生成新的重试请求。');
          await collabReloadAfterWrite();
          void data;
        } catch (err) { setWarn(err.message || '操作失败'); }
        finally { busyRef.current = false; setBusy(false); }
      };
      const saveCollabPermission = async (key, value) => {
        const wid = wsId; if (!wid) return;
        const before = col && col.state.workspaces.find((w) => w.workspaceId === wid);
        const oldValue = before && before.permissions ? before.permissions[key] : undefined;
        busyRef.current = true; seqRef.current += 1; setBusy(true); setWarn('');
        setCol((c) => c ? { ...c, state: { ...c.state, workspaces: c.state.workspaces.map((w) => w.workspaceId === wid ? { ...w, permissions: { ...w.permissions, [key]: value } } : w) } } : c);
        try {
          const data = await collabPostApi('/global-collab/api/workspaces/' + encodeURIComponent(wid) + '/permissions', { [key]: value });
          setCol((c) => c ? { ...c, state: { ...c.state, workspaces: c.state.workspaces.map((w) => w.workspaceId === wid ? { ...w, permissions: data.permissions } : w) } } : c);
          await collabReloadAfterWrite();
        } catch (err) {
          setCol((c) => c ? { ...c, state: { ...c.state, workspaces: c.state.workspaces.map((w) => w.workspaceId === wid ? { ...w, permissions: { ...w.permissions, [key]: oldValue } } : w) } } : c);
          setWarn('保存失败，已回滚：' + (err.message || err));
        } finally { busyRef.current = false; setBusy(false); }
      };
      const deleteArchived = async (sid) => {
        busyRef.current = true; seqRef.current += 1; setBusy(true); setWarn('');
        try {
          const data = await collabPostApi('/global-collab/api/recycle/' + encodeURIComponent(sid) + '/delete', {});
          setNotice(data.orphan ? ('已清理孤儿归档登记：' + (data.sessionId || sid)) : ('已移入隔离区：' + (data.quarantineId || '')));
          setRecycleConfirm(null);
          await collabReloadAfterWrite();
          try {
            const sessionsSvc = collabPageCtx && typeof collabPageCtx.get === 'function' ? collabPageCtx.get('sessions') : null;
            if (sessionsSvc && typeof sessionsSvc.refresh === 'function') await sessionsSvc.refresh();
          } catch (refreshErr) { setWarn('会话列表刷新失败：' + (refreshErr.message || refreshErr)); }
        } catch (err) { setWarn(err.message || '删除失败'); }
        finally { busyRef.current = false; setBusy(false); }
      };

      const ws = mem ? (mem.workspaces.find((w) => w.id === wsId) || mem.workspaces[0] || null) : null;
      const activeWsId = ws ? ws.id : '';
      const state = col && col.state;
      const logs = (col && col.logs) || [];
      const recycle = (col && col.recycle) || { items: [], total: 0 };
      const colWs = state ? state.workspaces.find((w) => w.workspaceId === activeWsId) : null;
      const cperms = colWs && colWs.permissions ? colWs.permissions : { sameWorkspace: true, crossWorkspace: false, idleWake: true, confirmIrreversible: true };
      const crossOn = state ? state.workspaces.filter((w) => w.permissions.crossWorkspace).length : 0;
      const wakeOn = state ? state.workspaces.filter((w) => w.permissions.idleWake).length : 0;
      const wcItems = state && state.waitCancelled ? state.waitCancelled.filter((it) => it.workspaceId === activeWsId) : [];
      const wcUnread = wcItems.filter((it) => !it.consumedAt).length;
      const pendingConfirm = state ? state.pendingConfirmationCount : 0;

      function statusMatch(t) {
        if (filter.status === 'all') return true;
        if (filter.status === 'needConfirm') return t.status === 'pending_confirm' || t.status === 'confirm_timeout';
        if (filter.status === 'active') return ['pending', 'delivered', 'in_progress', 'waiting'].includes(t.status);
        return t.status === filter.status;
      }
      const filteredLogs = logs.filter((t) => {
        if (!statusMatch(t)) return false;
        if (filter.scope === 'same' && t.from.workspaceId !== t.to.workspaceId) return false;
        if (filter.scope === 'cross' && t.from.workspaceId === t.to.workspaceId) return false;
        if (filter.confirmOnly && !(t.status === 'pending_confirm' || t.status === 'confirm_timeout')) return false;
        return true;
      });

      function toggleExpanded(id) { setExpanded((prev) => ({ ...prev, [id]: !prev[id] })); }
      function openSession(party) {
        const ui = collabPageCtx && collabPageCtx.get ? collabPageCtx.get('uiWorkspace') : null;
        if (ui && typeof ui.openSession === 'function') ui.openSession(party.sessionId);
      }
      function fromSessionAvailable(t) {
        const archived = (recycle.items || []).some((it) => it.sessionId === t.from.sessionId);
        const regRow = state && Array.isArray(state.workspaces) ? state.workspaces.find((w) => w.workspaceId === t.from.workspaceId) : null;
        const exists = regRow && Array.isArray(regRow.sessionIds)
          ? regRow.sessionIds.includes(t.from.sessionId)
          : (mem.workspaces || []).some((w) => (w.sessions || []).some((s) => s.id === t.from.sessionId));
        return exists && !archived;
      }

      // memory banner pieces
      const memoryBanner = (mem && ws && state) ? h(React.Fragment, null,
        h(GlobalMemory, { data: mem, run: memoryRun, busy }),
        h('div', { className: 'gc-card' },
          h('h2', null, '协作权限 · ' + (ws.name || ws.id)),
          h('p', { className: 'gc-hint' }, '每个工作区独立设置，按工作区手动开启；勾选后立即保存。'),
          h('div', { className: 'gc-grid' }, COLLAB_PERMISSION_META.map(([key, label, detail]) => h('label', { key, className: 'gc-perm-row' },
            h('input', { type: 'checkbox', checked: Boolean(cperms[key]), disabled: busy, 'aria-label': label, onChange: (e) => void saveCollabPermission(key, e.target.checked) }),
            h('span', null, h('strong', null, label), h('small', null, detail)))))),
        h('div', { className: 'gc-memory' }, h(WorkspacePanel, { data: { ...mem, workspaces: [ws] }, run: memoryRun, busy })),
        settingsOpen ? h(SettingsPanel, { data: mem, run: memoryRun, busy }) : null
      ) : null;

      const shownLogs = filteredLogs;
      let wcPanel = h('p', { className: 'gc-hint', style: { marginBottom: 0 } }, '当前工作区没有未消费的等待取消提醒。');
      if (wcUnread) {
        if (wcOpen) wcPanel = h('div', null, wcItems.filter((it) => !it.consumedAt).map((it) => h('div', { key: it.reminderId, style: { marginTop: 5 } },
          h('button', { className: 'gc-btn', title: '跳到线程 ' + it.requestId, onClick: () => { setTab('logs'); setFilter({ status: 'all', scope: 'all', confirmOnly: false }); setExpanded((prev) => ({ ...prev, [it.requestId]: true })); } }, '查看线程 ' + it.requestId),
          h('span', null, ' ' + (it.title || '') + ' · ' + ((it.to && it.to.labelAtSend) || '') + ' · ' + (it.createdAt || '')))));
        else wcPanel = h('p', { className: 'gc-hint', style: { marginBottom: 0 } }, '点击展开摘要。');
      }
      const logsBanner = h(React.Fragment, null,
        h('p', { className: 'gc-hint', style: { margin: '0 0 8px' } }, '目标回复只写入线程，不会自动唤醒或注入发起方；发起方可在本页查看或用 global_collab_read 拉取。'),
        h('div', { className: 'gc-wc' },
          h('div', { className: 'gc-actions' },
            h('strong', null, '等待取消提醒（' + wcUnread + '）'),
            wcUnread ? h('button', { className: 'gc-btn', onClick: () => setWcOpen((v) => !v), 'aria-expanded': wcOpen ? 'true' : 'false' }, wcOpen ? '收起摘要' : '展开摘要') : null),
          wcPanel),
        h('div', { className: 'gc-filters' },
          h('select', { className: 'gm-select', 'aria-label': '按状态筛选', value: filter.status, onChange: (e) => setFilter((f) => ({ ...f, status: e.target.value })) }, COLLAB_STATUS_FILTERS.map(([k, label]) => h('option', { key: k, value: k }, label))),
          h('select', { className: 'gm-select', 'aria-label': '同区或跨区筛选', value: filter.scope, onChange: (e) => setFilter((f) => ({ ...f, scope: e.target.value })) }, [['all', '全部范围'], ['same', '同区'], ['cross', '跨区']].map(([k, label]) => h('option', { key: k, value: k }, label))),
          h('label', { style: { display: 'flex', gap: 4, alignItems: 'center', fontSize: 12.5 } }, h('input', { type: 'checkbox', checked: filter.confirmOnly, onChange: (e) => setFilter((f) => ({ ...f, confirmOnly: e.target.checked })) }), '只看待确认（' + pendingConfirm + '）'),
        filter.status !== 'all' || filter.scope !== 'all' || filter.confirmOnly ? h('button', { className: 'gc-btn', onClick: () => setFilter({ status: 'all', scope: 'all', confirmOnly: false }) }, '清除筛选') : null),
        shownLogs.length === 0 ? h('p', { className: 'gc-hint' }, logs.length ? '没有符合筛选的协作记录。' : '还没有协作记录。') : shownLogs.map((t) => {
          const open = Boolean(expanded[t.requestId]);
          const isConfirm = t.status === 'pending_confirm' || t.status === 'confirm_timeout';
          const isActive = ['pending', 'delivered', 'in_progress', 'waiting'].includes(t.status);
          const canRetry = t.status === 'failed' || t.status === 'expired';
          const same = t.from.workspaceId === t.to.workspaceId;
          const curFrom = collabNowLabel(t.from, mem);
          const curTo = collabNowLabel(t.to, mem);
          return h('div', { key: t.requestId },
            h('div', { id: 'gc-thread-' + t.requestId, className: 'gc-row', role: 'button', tabIndex: 0, 'aria-expanded': open ? 'true' : 'false',
              onClick: () => toggleExpanded(t.requestId),
              onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleExpanded(t.requestId); } } },
              h('span', { className: 'gc-badge' }, COLLAB_STATUS_LABEL[t.status] || t.status),
              h('span', { className: 'gc-badge' }, same ? '同区' : '跨区'),
              h('span', { className: 'gc-row-title' }, t.title),
              h('span', { className: 'gc-row-meta' }, t.from.labelAtSend + ' → ' + t.to.labelAtSend),
              h('span', { className: 'gc-row-meta' }, t.requestId + ' · ' + (t.createdAt || ''))),
            open ? h('div', { className: 'gc-detail' },
              h('div', { className: 'gc-pre' }, '说明：' + (t.brief || '')),
              (t.acceptance && t.acceptance.length) ? h('div', { className: 'gc-pre' }, '验收：' + t.acceptance.map((x, i) => (i + 1) + ') ' + x).join('；')) : null,
              h('div', { className: 'gc-row-meta' }, '授权方式：' + (t.authorization ? t.authorization.mode : '') + (t.authorization && t.authorization.basis ? ' · ' + t.authorization.basis : '')),
              isConfirm ? h(React.Fragment, null,
                ((t.ownerQuote || (t.authorization && t.authorization.ownerQuote)) ? h('div', { className: 'gc-pre' }, '主人原话：' + (t.ownerQuote || (t.authorization && t.authorization.ownerQuote))) : null),
                h('div', { className: 'gc-row-meta' }, '待确认原因：' + ((t.authorization && (t.authorization.basisDetail || t.authorization.basis)) || '—')),
                h('div', { className: 'gc-row-meta' }, '目标：' + (t.to.labelAtSend || ((t.to.title || '') + ' · ' + collabShort(t.to.sessionId))) ),
                h('div', { className: 'gc-row-meta' }, '预计超时时间：' + (t.confirmPromptAt || '—') + (t.expiresAt ? '；最终过期：' + t.expiresAt : '')),
                t.status === 'confirm_timeout' ? h('div', { className: 'gc-badge warn' }, '已超时·未发送') : null) : null,
              h('div', { className: 'gc-row-meta' }, '发送时名称：' + t.from.labelAtSend + ' → ' + t.to.labelAtSend),
              (curFrom && curFrom !== t.from.labelAtSend) || (curTo && curTo !== t.to.labelAtSend) ? h('div', { className: 'gc-row-meta' }, '现名：' + (curFrom || '?') + ' → ' + (curTo || '?')) : null,
              h('ul', { className: 'gc-timeline' }, (t.events || []).map((ev) => h('li', { key: ev.seq }, '#' + ev.seq + ' ' + (ev.kind || ev.type) + ' · ' + (ev.createdAt || '') + ' · ' + (ev.text || ev.summary || ''),
                (ev.deliverables && ev.deliverables.length) ? h('span', { className: 'gc-pre' }, ' 交付物：' + ev.deliverables.map((d) => '[' + d.type + '] ' + d.ref).join('；')) : null))),
              h('div', { className: 'gc-actions' },
                isConfirm ? h('button', { className: 'gc-btn', disabled: busy, onClick: (e) => { e.stopPropagation(); void act(t.requestId, 'confirm'); } }, '同意发送') : null,
                isConfirm ? h('button', { className: 'gc-btn danger', disabled: busy, onClick: (e) => { e.stopPropagation(); void act(t.requestId, 'reject'); } }, '拒绝') : null,
                isActive ? h('button', { className: 'gc-btn', disabled: busy, onClick: (e) => { e.stopPropagation(); void act(t.requestId, 'cancel'); } }, '取消') : null,
                canRetry ? h('button', { className: 'gc-btn', disabled: busy, onClick: (e) => { e.stopPropagation(); void act(t.requestId, 'retry'); } }, '重试') : null,
                fromSessionAvailable(t)
                  ? h('button', { className: 'gc-btn', onClick: (e) => { e.stopPropagation(); openSession(t.from); } }, '打开发起会话 →')
                  : h('button', { className: 'gc-btn', disabled: true, title: '发起会话不存在或已归档' }, '打开发起会话 →'),
                !fromSessionAvailable(t) ? h('span', { className: 'gc-row-meta' }, '发起会话不存在或已归档') : null),
              h('div', { className: 'gc-row-meta' }, 'threadId=' + t.threadId + ' · 更新时间 ' + (t.updatedAt || '')))
            : null,
          );
        }));
      const recycleItems = recycle.items || [];
      const shownRecycle = recycleFilter === 'all' ? recycleItems : recycleItems.filter((it) => it.workspaceId === recycleFilter);
      const recycleBanner = h(React.Fragment, null,
        h('div', { className: 'gc-filters' },
          h('select', { className: 'gm-select', 'aria-label': '按工作区筛选回收站', value: recycleFilter, onChange: (e) => setRecycleFilter(e.target.value) }, [['all', '全部工作区']].concat(((mem && mem.workspaces) || []).map((w) => [w.id, w.name || w.id])).map(([k, label]) => h('option', { key: k, value: k }, label)))),
        shownRecycle.length === 0 ? h('p', { className: 'gc-hint' }, '回收站为空（已归档的会话会出现在这里）') : shownRecycle.map((it) => h('div', { key: it.sessionId, className: 'gc-card' },
          h('div', { className: 'gc-row-title' }, it.label),
          h('div', { className: 'gc-row-meta gc-mono' }, it.sessionId),
          h('div', { className: 'gc-row-meta' }, it.orphan ? ('工作区：' + (it.workspaceTitle || '') + ' · 归档但无产物：只会摘除孤儿归档登记，不移动/删除隔离区文件。') : ('工作区：' + (it.workspaceTitle || '') + ' · 归档会话；删除前需要二次确认。')),
          recycleConfirm === it.sessionId
            ? h('div', { className: 'gc-notice warn' }, it.orphan
              ? ('确认清理孤儿归档登记「' + (it.title || '未命名会话') + ' · ' + it.shortId + '」？工作区「' + (it.workspaceTitle || '') + '」，sessionId=' + it.sessionId + '。该会话无剩余日志/projcache 产物（原文件已在隔离区）；确认后只摘除 archivedSessionIds 登记，不删除任何文件，隔离区原样保留。')
              : ('确认删除「' + (it.title || '未命名会话') + ' · ' + it.shortId + '」？工作区「' + (it.workspaceTitle || '') + '」，sessionId=' + it.sessionId + '。将把会话日志与 projcache 移到插件隔离区；删除后不能打开这个会话，附件不动。'),
                h('div', { className: 'gc-actions', style: { marginTop: 6 } },
                  h('button', { className: 'gc-btn danger', disabled: busy, onClick: () => void deleteArchived(it.sessionId) }, '确认删除'),
                  h('button', { className: 'gc-btn', disabled: busy, onClick: () => setRecycleConfirm(null) }, '取消')))
            : h('div', { className: 'gc-actions' }, h('button', { className: 'gc-btn danger', disabled: busy, onClick: () => setRecycleConfirm(it.sessionId) }, '删除')))),
      );

      return h('div', { className: 'gc-page' },
        h('style', null, [CSS_TEXT].concat(COLLAB_CSS).join('\n')),
        h('div', { className: 'gc-head' },
          h('div', null, h('h1', null, '全局协作'), h('p', null, '跨工作区协作：默认关闭，按工作区手动开启 · 已开启 ' + crossOn + ' 个 · 空闲唤醒已开启 ' + wakeOn + ' 个'), h('p', null, '每个工作区独立设置；在「全局记忆」里点右侧开关即可为当前工作区开启。')),
          h('div', { className: 'gc-actions' }, h('button', { className: 'gc-btn gc-mobile-toggle', onClick: () => setMobileOpen((v) => !v), 'aria-expanded': mobileOpen ? 'true' : 'false' }, '选择工作区'), h('button', { className: 'gc-btn', onClick: () => { setTab('memory'); setSettingsOpen(true); } }, '设置'), h('button', { className: 'gc-btn', disabled: busy, onClick: () => void load() }, '刷新'))),
        warn ? h('div', { className: 'gc-notice warn', role: 'status' }, warn) : null,
        notice ? h('div', { className: 'gc-notice', role: 'status' }, notice) : null,
        error ? h('div', { className: 'gc-notice warn', role: 'alert' }, error) : null,
        loading && !mem ? h('div', { className: 'gm-load' }, '正在读取全局协作…') : null,
        mem && col ? h(React.Fragment, null,
          h('div', { className: 'gc-banners' },
            h('button', { className: 'gc-bannerbtn', 'aria-pressed': tab === 'memory' ? 'true' : 'false', onClick: () => setTab('memory') }, '全局记忆'),
            h('button', { className: 'gc-bannerbtn', 'aria-pressed': tab === 'logs' ? 'true' : 'false', onClick: () => setTab('logs') }, '跨会话日志' + (pendingConfirm ? ' (' + pendingConfirm + ')' : '')),
            h('button', { className: 'gc-bannerbtn', 'aria-pressed': tab === 'recycle' ? 'true' : 'false', onClick: () => setTab('recycle') }, '回收站 (' + (recycle.total || 0) + ')')),
          h('div', { className: 'gc-layout' },
            h('aside', { className: 'gc-side' + (mobileOpen ? ' open' : '') },
              h('div', { className: 'gc-side-head' }, h('span', null, '工作区（' + mem.workspaces.length + '）')),
              mem.workspaces.length === 0 ? h('p', { className: 'gc-hint' }, '还没有登记工作区。') : mem.workspaces.map((w) => {
                const cw = state.workspaces.find((x) => x.workspaceId === w.id);
                const cp = cw ? cw.permissions : { sameWorkspace: true, crossWorkspace: false, idleWake: true, confirmIrreversible: true };
                return h('button', { key: w.id, className: 'gc-ws', 'aria-current': w.id === activeWsId ? 'true' : 'false', onClick: () => { setWsId(w.id); setMobileOpen(false); } },
                  h('div', { className: 'gc-ws-name' }, w.name || w.id),
                  h('div', { className: 'gc-ws-path' }, (w.path || w.id)),
                  h('div', { className: 'gc-ws-badges' }, h('span', { className: 'gc-badge ' + (cp.crossWorkspace ? '' : 'warn') }, '跨区' + (cp.crossWorkspace ? '开' : '关')), h('span', { className: 'gc-badge ' + (cp.idleWake ? '' : 'warn') }, '唤醒' + (cp.idleWake ? '开' : '关')), cp.sameWorkspace ? null : h('span', { className: 'gc-badge warn' }, '同区关'), cp.confirmIrreversible ? null : h('span', { className: 'gc-badge warn' }, '不可逆关')));
              })),
            h('div', { className: 'gc-main' },
              tab === 'memory' ? (memoryBanner || h('p', { className: 'gc-hint' }, '还没有可选工作区。')) : null,
              tab === 'logs' ? logsBanner : null,
              tab === 'recycle' ? recycleBanner : null)) ) : null
      );
    }

    return {
      inject: ['slots', 'actionCards'],
      apply(ctx) {
        collabPageCtx = ctx;
        ctx.effect(() => ctx.actionCards.register({ action: ACTION, locale: 'globalMemory', Body: ProposalCardBody }), 'global-cooperation: card body');
        ctx.effect(() => ctx.actionCards.register({ action: COLLAB_CONFIRM_ACTION, locale: 'globalCollabConfirm', Body: CollabConfirmCardBody }), 'global-cooperation: collab confirm card body');
        ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: PANEL_ID }, CollabPage));
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist', id: PANEL_ID, order: 6, label: () => '全局协作',
        }, MemoryIcon));
      },
    };
  },
});
