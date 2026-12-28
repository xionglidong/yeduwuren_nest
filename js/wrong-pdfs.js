(() => {
  const api = '/api/v1/wrong-pdfs';
  const admin = document.getElementById('pdfWrongPanel');
  const dialog = document.createElement('dialog');
  dialog.className = 'rounded-2xl p-5 shadow-xl w-full max-w-2xl';
  dialog.style.cssText = 'margin:auto;width:min(95vw,680px);max-height:90vh;overflow:auto';
  document.body.append(dialog);
  const filters = document.getElementById('wrongPdfFilters');
  const panel = document.getElementById('wrongPdfResults') || document.createElement('div');
  const escape = value => String(value).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  const button = 'px-3 py-2 text-sm font-medium rounded-lg bg-indigo-50 text-indigo-700 hover:bg-indigo-100 disabled:opacity-40';
  const primary = 'px-4 py-2 rounded-lg bg-indigo-600 text-white text-sm disabled:opacity-40';
  function filenameField(filename = '') {
    return `<label class="block text-sm font-medium">错题 PDF 文件名
      <input name="filename" class="block w-full border p-2 mt-2 rounded-lg" required
        value="${escape(filename)}" placeholder="输入文件名，自动补全 .pdf">
    </label>`;
  }
  let page = 1, requestId = 0;
  const studentQuery = () => admin ? '' : '&studentId=' + encodeURIComponent(studentInfo.id || '');

  async function request(path, method = 'GET', data) {
    const response = await fetch(api + path, {
      method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.message || '请求失败，请重试');
    return result;
  }

  function open(title, content) {
    dialog.innerHTML = `<div class="flex justify-between items-center mb-4">
      <h3 class="text-lg font-bold text-gray-800">${title}</h3>
      <button type="button" class="${button}" aria-label="关闭">关闭</button></div>`;
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.append(content);
    if (!dialog.open) dialog.showModal();
  }

  async function load(next = 1) {
    const token = ++requestId;
    page = next;
    panel.innerHTML = '<p class="text-sm text-gray-500 py-4">正在加载…</p>';
    try {
      const query = new URLSearchParams({ page });
      if (filters) {
        for (const [key, value] of new FormData(filters)) {
          if (value) query.set(key, value);
        }
      }
      const data = await request('?' + query + studentQuery());
      if (token !== requestId) return;
      if (page > 1 && !data.records.length) return load(Math.max(1, data.pages));
      const labels = admin ? ['交卷 / 新增时间','文件名','对应学生','学号','状态','作答图片','操作'] : ['文件名','作答状态','操作'];
      panel.innerHTML = `<div class="flex justify-between items-center mb-3 text-sm text-gray-500">
        <span>共 ${data.total} 份</span>
        <div class="flex gap-2">
          ${admin ? `<button class="${primary}" data-create>新增</button>` : ''}
          <button class="${button}" data-refresh>刷新列表</button>
        </div></div>
        <div class="overflow-x-auto"><table class="w-full text-left text-sm">
        <thead class="bg-gray-50 text-gray-500"><tr>${labels.map(t => '<th class="p-2 whitespace-nowrap">'+t+'</th>').join('')}</tr></thead>
        <tbody></tbody></table></div>
        ${data.total ? '' : '<p class="py-8 text-center text-gray-500">暂无历史错题</p>'}
        ${data.pages > 1 ? `<div class="flex justify-end items-center gap-3 text-sm mt-4">
        <button class="${button}" data-prev ${page===1?'disabled':''}>上一页</button>${page} / ${data.pages}
        <button class="${button}" data-next ${page===data.pages?'disabled':''}>下一页</button></div>` : ''}`;
      if (admin) panel.querySelector('[data-create]').onclick = createManual;
      panel.querySelector('[data-refresh]').onclick = () => load(page);
      if (data.pages > 1) {
        panel.querySelector('[data-prev]').onclick = () => load(page - 1);
        panel.querySelector('[data-next]').onclick = () => load(page + 1);
      }
      for (const row of data.records) {
        const tr = panel.querySelector('tbody').insertRow();
        tr.className = 'border-b border-gray-100';
        const pending = row.status === '待改错';
        const href = api + '/' + encodeURIComponent(row.id) + '/file?v=' + row.revision + studentQuery();
        const images = (row.images || []).map((url,i) => `<a href="${escape(url)}" target="_blank" rel="noopener"><img class="w-12 h-12 rounded object-cover border" src="${escape(url)}" alt="作答图${i+1}"></a>`).join('');
        tr.innerHTML = `${admin ? '<td class="p-2">'+new Date(row.submittedAt).toLocaleString('zh-CN')+(row.manual?'<div class="text-xs text-indigo-600">手动新增</div>':'')+'</td>' : ''}
          <td class="p-2 break-all"><a class="text-indigo-700 hover:underline" href="${href}" target="_blank" rel="noopener">${escape(row.filename)}</a></td>
          ${admin ? `<td class="p-2">${escape(row.studentName)}</td><td class="p-2">${escape(row.studentId)}</td>` : ''}
          <td class="p-2 whitespace-nowrap ${pending?'text-amber-600':'text-green-600'}">${row.status}${row.hidden?'<div class="text-gray-500">已隐藏</div>':''}</td>
          ${admin ? `<td class="p-2">${pending && images?'上次作答':''}<div class="flex flex-wrap gap-1">${images || '—'}</div></td>` : ''}
          <td class="p-2 whitespace-nowrap">
          ${admin ? '' : `<a class="text-indigo-600 mr-2" target="_blank" rel="noopener" href="${href}">查看</a>`}
          ${admin || pending ? `<button class="${button}">${admin?'编辑':'作答'}</button>` : ''}</td>`;
        if (admin || pending) tr.querySelector('button').onclick = () => edit(row);
      }
    } catch (error) {
      if (token === requestId) panel.textContent = error.message;
    }
  }

  async function createManual() {
    const form = document.createElement('form');
    const field = 'block w-full p-2 border border-gray-300 rounded-lg mt-2 text-sm bg-white';
    form.innerHTML = `
      <fieldset disabled class="space-y-4">
        <div>
          <label class="text-sm font-medium" for="wrongSource">已有 PDF</label>
          <input class="${field}" type="search" name="pdfSearch" placeholder="输入部分文件名筛选 PDF" aria-label="筛选 PDF 文件名" autocomplete="off">
          <select id="wrongSource" class="${field}" name="source" required></select>
        </div>
        <a hidden data-preview target="_blank" rel="noopener" class="text-sm text-indigo-600 break-all"></a>
        ${filenameField()}
        <label class="block text-sm font-medium">题号
          <input name="questions" required class="${field}" maxlength="2000" placeholder="例如 1, 3">
          <span class="block text-xs text-gray-500 mt-1">用中英文逗号或空格分隔</span>
        </label>
        <div>
          <label class="text-sm font-medium" for="wrongStudent">对应学生</label>
          <input class="${field}" type="search" name="studentSearch" placeholder="按姓名或学号筛选" aria-label="筛选学生" autocomplete="off">
          <select id="wrongStudent" required name="studentId" class="${field}"></select>
        </div>
        <button class="${primary}" type="submit">生成错题 PDF</button>
      </fieldset>
      <p role="status" class="mt-3 text-sm text-gray-600">正在加载 PDF 和学生…</p>`;
    open('新增错题 PDF', form);
    const status = form.querySelector('[role=status]');
    const fieldset = form.querySelector('fieldset');
    const { source, studentId, questions, filename, pdfSearch, studentSearch } = form.elements;
    const preview = form.querySelector('[data-preview]');
    const fetchOptions = async url => {
      const res = await fetch(url);
      if (!res.ok) throw new Error('无法获取资源或学生信息，请重新打开新增窗口。');
      return res.json();
    };
    try {
      const [files, students] = await Promise.all([
        fetchOptions('/api/v1/upload/pdfs'), fetchOptions('/api/v1/students/map')
      ]);
      const pdfNames = files.map(file => file.name).filter(name => /\.pdf$/i.test(name));
      source.onchange = () => {
        if (!filename.value.trim() || filename.value === filename.defaultValue) filename.value = source.value;
        filename.defaultValue = source.value;
        preview.hidden = !source.value;
        preview.href = '/pdf/' + encodeURIComponent(source.value);
        preview.textContent = '查看原卷 · ' + source.value;
      };
      pdfSearch.oninput = () => {
        const query = pdfSearch.value.trim().toLowerCase();
        const selected = source.value;
        const matches = pdfNames.filter(name => name.toLowerCase().includes(query));
        const options = matches.map(name => new Option(name, name));
        source.replaceChildren(new Option(matches.length ? '请选择资源库中的 PDF（' + matches.length + ' 份）' : '没有匹配的 PDF', ''), ...options);
        if (selected && matches.includes(selected)) source.value = selected;
        else if (selected) source.onchange();
      };
      pdfSearch.onkeydown = event => {
        if (event.key === 'Enter' && !event.isComposing) event.preventDefault();
      };
      pdfSearch.oninput();
      const entries = Object.entries(students).sort(([a,x],[b,y]) =>
        Number(!!x.isArchived) - Number(!!y.isArchived) || a.localeCompare(b, 'zh-CN', { numeric:true }));
      studentSearch.oninput = () => {
        const query = studentSearch.value.trim().toLowerCase();
        studentId.replaceChildren(new Option('请选择学生', ''));
        for (const [id, student] of entries) {
          const text = [student.name, id, student.grade, student.isArchived ? '已归档' : ''].filter(Boolean).join(' · ');
          if (text.toLowerCase().includes(query)) studentId.add(new Option(text, id));
        }
        if (studentId.length === 1) studentId.options[0].text = '没有匹配的学生';
      };
      studentSearch.oninput();
      if (source.length === 1) throw new Error('资源库暂无 PDF，请先在 PDF 资源库上传。');
      if (!entries.length) throw new Error('暂无学生可选。');
      fieldset.disabled = false;
      status.textContent = '';
    } catch (error) {
      status.textContent = error.message;
      return;
    }
    form.onsubmit = async event => {
      event.preventDefault();
      if (fieldset.disabled) return;
      fieldset.disabled = true;
      status.className = 'mt-3 text-sm text-indigo-600';
      status.textContent = '正在剪切并生成错题 PDF…';
      try {
        await request('', 'POST', { source: source.value, questions: questions.value,
          studentId: studentId.value, filename: filename.value });
        if (dialog.contains(form)) dialog.close();
        load(1);
      } catch (error) {
        status.textContent = error.message;
        status.className = 'mt-3 text-sm text-red-600';
        fieldset.disabled = false;
      }
    };
  }

  function edit(row) {
    const form = document.createElement('form');
    const studentId = admin ? null : studentInfo.id;
    const photos = new Set();
    form.innerHTML = `<p class="break-all text-sm mb-4 text-gray-600">${escape(row.filename)}</p>
      <fieldset class="space-y-4">${admin ? `
        ${filenameField(row.filename)}
        <div class="flex flex-wrap gap-2 items-center">
          <button class="${button}" type="submit" value="rename">仅保存文件名</button>
          <span class="text-xs text-gray-500">保留作答图片和状态</span>
        </div>
        <label class="block text-sm">题号（用逗号或空格分隔，支持 1, 3-5, 8~10）
        <input name="questions" class="block w-full border p-2 mt-2 rounded-lg" value="${escape(row.questions)}" required></label>
        <p class="text-xs text-gray-500">重新生成会覆盖原 PDF，状态重置为待改错。学生再次提交后替换上次图片。</p>
        <div class="flex gap-2 flex-wrap">
        <button class="${primary}" type="submit" value="regenerate">重新生成 PDF</button>
        <button type="submit" formnovalidate value="hide" class="${button}">${row.hidden?'取消隐藏':'隐藏'}</button>
        <button type="submit" formnovalidate value="delete" class="text-red-600 text-sm px-3">删除</button></div>` : `
        <input hidden type="file" multiple accept="image/jpeg,image/png,image/gif,image/webp">
        <div class="flex items-center flex-wrap gap-3">
          <button type="button" class="${button}" data-add><i class="fa fa-upload mr-1"></i>上传图片</button>
          <span class="text-sm text-gray-500" aria-live="polite" data-count>可分次添加，选好后统一提交</span>
        </div>
        <div class="flex gap-3 flex-wrap" data-preview></div>
        <button class="${primary}" type="submit" disabled>提交作答</button>
        <button type="button" class="${button}" data-back>返回清单</button>`}</fieldset>
      <p role="status" class="mt-2 text-sm text-red-600"></p>`;
    if (!admin) {
      form.querySelector('[data-back]').onclick = showList;
      const picker = form.querySelector('input[type=file]');
      const add = form.querySelector('[data-add]');
      const preview = form.querySelector('[data-preview]');
      const updateCount = () => {
        form.querySelector('[data-count]').textContent = photos.size
          ? `已添加 ${photos.size} 张，可继续上传` : '可分次添加，选好后统一提交';
        form.querySelector('[type=submit]').disabled = !photos.size;
      };
      add.onclick = () => picker.click();
      picker.onchange = () => {
        for (const file of picker.files) {
          const entry = { file };
          photos.add(entry);
          const item = document.createElement('div');
          item.className = 'flex flex-col items-center gap-1';
          const img = new Image();
          img.className = 'w-20 h-20 rounded object-cover';
          img.alt = file.name;
          img.onload = img.onerror = () => URL.revokeObjectURL(img.src);
          img.src = URL.createObjectURL(file);
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'text-xs text-red-600 p-1';
          remove.textContent = '移除';
          remove.onclick = () => {
            item.remove();
            photos.delete(entry);
            updateCount();
            add.focus();
          };
          item.append(img, remove);
          preview.append(item);
        }
        picker.value = '';
        updateCount();
      };
    }
    form.onsubmit = async event => {
      event.preventDefault();
      const action = event.submitter?.value;
      const path = '/' + row.id;
      const status = form.querySelector('[role=status]');
      if (action === 'delete' && !confirm('确定删除这份错题 PDF 和作答记录？')) return;
      if (action === 'regenerate' && !confirm('确定覆盖原 PDF 并重置为待改错？')) return;
      const fieldset = form.querySelector('fieldset');
      fieldset.disabled = true;
      status.textContent = '正在处理…';
      try {
        if (!admin) {
          const images = [];
          for (const photo of photos) {
            status.textContent = `正在上传第 ${images.length + 1} / ${photos.size} 张图片…`;
            if (!photo.url) {
              const result = await fetchJson('/api/v1/upload/image', { image: await getBase64(photo.file) }, 'POST');
              if (!result?.url) throw new Error('图片上传失败，请重试');
              photo.url = result.url;
            }
            images.push(photo.url);
          }
          await request(path + '/answers', 'POST', { studentId, revision: row.revision, images });
        } else if (action === 'delete') await request(path, 'DELETE');
        else if (action === 'hide') await request(path, 'PATCH', { hidden: !row.hidden });
        else if (action === 'regenerate') await request(path + '/regenerate', 'POST', {
          questions: form.elements.questions.value, filename: form.elements.filename.value
        });
        else await request(path + '/filename', 'PATCH', { filename: form.elements.filename.value });
        if (dialog.contains(form) && dialog.open) {
          if (admin) dialog.close();
          else open('历史错题', panel);
        }
        load(page);
      } catch (error) {
        status.textContent = error.message;
        fieldset.disabled = false;
      }
    };
    open(admin ? '编辑错题 PDF' : '上传作答', form);
  }

  function showList() {
    open('历史错题', panel);
    load();
  }
  if (admin) {
    filters.onchange = () => load();
    filters.onreset = () => queueMicrotask(() => load());
    filters.onsubmit = event => { event.preventDefault(); load(); };
    const regular = document.getElementById('pdfRegularTab');
    const wrong = document.getElementById('pdfWrongTab');
    for (const tab of [regular, wrong]) tab.onclick = () => {
      admin.hidden = tab !== wrong;
      document.getElementById('pdfRegularPanel').hidden = tab === wrong;
      for (const item of [regular, wrong]) item.className = item === tab ? 'pb-2 text-indigo-600 border-b-2 border-indigo-600' : 'pb-2 text-gray-500';
      if (tab === wrong) load();
    };
  } else {
    document.addEventListener('click', e => {
      if (e.target.closest('#openWrongList')) showList();
    });
  }
})();
