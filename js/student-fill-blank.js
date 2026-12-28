// 填空题数组始终按原题顺序保存。勾选框只表示本次选择，确认后才写入 fbAnswered。
function fillBlankStates(paper, record) {
  return Array.from({ length: paper.fillInBlankCount || 0 }, (_, i) => {
    if (!record || record.fillInBlankConfirmed === false) return false;
    if (Array.isArray(record.fillInBlankAnswered)) return record.fillInBlankAnswered[i] === true;
    const score = record.fillInBlankDetails?.[i];
    return score !== null && score !== undefined && score !== '';
  });
}

function fillBlankNumber(paper, index) {
  return Number(paper.questionCount || 0) + index + 1;
}

function fillBlankPoints(paper, index) {
  return Number(paper.fbPointsArray?.[index] ?? paper.fillInBlankConfig?.[index]?.points ?? paper.fillInBlankPoints) || 0;
}

function fillBlankReferenceHtml(paper, answered) {
  const images = [].concat(paper.fillInBlankAnswerImage || []);
  // 先按题号取图，再过滤显示，避免缺图或跳题导致后面的答案错位。
  const length = answered.every(Boolean) ? Math.max(answered.length, images.length) : answered.length;
  const items = Array.from({ length }, (_, i) => {
    const extra = i >= answered.length;
    const url = String(images[i] || '').trim();
    if (extra ? !url : !answered[i]) return '';
    const title = extra ? `补充答案 ${i - answered.length + 1}` : `第 ${fillBlankNumber(paper, i)} 题`;
    return `<figure class="min-w-0">
      <figcaption class="mb-1 text-sm font-medium text-green-800">${title}</figcaption>
      ${url ? `<img src="${escapeHtmlText(url)}" alt="${title}参考答案" onclick="showImagePreview(this.src)"
        class="max-h-64 w-full rounded border bg-white object-contain cursor-zoom-in">`
        : '<p class="text-sm text-gray-500">暂无答案</p>'}
    </figure>`;
  }).join('');
  return `<div class="space-y-3 max-h-[400px] overflow-y-auto">${items}</div>`;
}

function renderFillBlankSection() {
  const section = document.getElementById('fillBlankSection');
  const paper = currentPaper;
  const count = Number(paper.fillInBlankCount) || 0;
  const previous = fillBlankStates(paper, currentPartialRecord);
  fbAnswered = [...previous];
  fbIsConfirmed = previous.some(Boolean);
  confirmedFbImages = fbIsConfirmed ? [...uploadedFbImages] : [];
  fbJudgments = previous.map((done, i) => {
    if (!done) return null;
    const score = currentPartialRecord.fillInBlankDetails?.[i];
    return score === true ? fillBlankPoints(paper, i) : Number(score) || 0;
  });
  fbSelfScore = 0;
  section.replaceChildren();
  section.classList.toggle('hidden', !count);
  if (!count) {
    uploadedFbImages = [];
    return;
  }

  const total = previous.reduce((sum, _, i) => sum + fillBlankPoints(paper, i), 0);
  const hasPrevious = fbIsConfirmed;
  const previousImageCount = confirmedFbImages.length;
  let confirmedNow = false;
  let replacing = false;
  let uploading = false;
  section.innerHTML = `
    <h4 class="text-lg font-bold mb-4 flex items-center flex-wrap gap-2">
      <i class="fa fa-pencil text-primary"></i> 填空题部分
      <span class="text-sm bg-gray-100 px-2 py-1 rounded text-gray-600">共 ${count} 题 · 总分 ${total} 分</span>
    </h4>
    <input type="file" id="fbUploadInput" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden>
    <button type="button" id="fbUploadStep" class="w-full text-center p-6 border-2 border-dashed border-gray-300 rounded-lg hover:bg-gray-50">
      <i class="fa fa-cloud-upload text-4xl text-gray-400 mb-3"></i>
      <span class="block font-medium text-gray-700">点击上传答题卡照片（可多选）</span>
      <span class="block text-sm text-gray-500 mt-1">上传后勾选已作答的题号，确认后查看参考答案</span>
    </button>
    <p id="fbUploadStatus" role="status" class="text-sm text-indigo-600"></p>
    <div id="fbGradingStep" class="hidden">
      <div id="fbReviewGrid" class="grid gap-4">
        <div class="min-w-0 border rounded-lg p-3">
          <h5 class="text-center font-bold mb-2 text-gray-700">你的答卷</h5>
          <div id="fbStudentImagesContainer" class="max-h-[400px] overflow-y-auto space-y-2"></div>
          <div id="fbActionButtons" class="mt-3">
            <div class="flex justify-center gap-2 flex-wrap">
              <button type="button" id="fbAppendImageBtn" class="px-3 py-2 bg-indigo-50 text-indigo-600 rounded-lg text-sm">
                <i class="fa fa-camera mr-1"></i>继续添加</button>
              <button type="button" id="fbReuploadBtn" class="px-3 py-2 bg-gray-100 text-gray-700 rounded-lg text-sm">
                <i class="fa fa-refresh mr-1"></i>重新上传全部</button>
            </div>
            <p id="fbContinueHint" class="hidden text-sm text-gray-500 mt-3">请继续添加本次答卷照片，再勾选新作答的题号。</p>
            <div id="fbSelection" class="mt-4 border-t pt-3">
              <div class="flex items-center justify-between flex-wrap gap-2">
                <h5 class="text-sm font-bold text-gray-700">勾选本次已作答的题号</h5>
                <button type="button" id="fbSelectAllBtn" class="rounded-lg px-3 py-1.5 text-sm bg-indigo-50 text-indigo-700">全选</button>
              </div>
              <div id="fbAnswerChoices" class="grid gap-2 my-3" style="grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr))">
                ${previous.map((locked, i) => `
                  <label class="flex items-center gap-2 p-2 border rounded-lg text-sm ${locked ? 'bg-gray-100 text-gray-500' : 'cursor-pointer'}">
                    <input type="checkbox" class="fb-answered-checkbox w-4 h-4 accent-indigo-600" data-index="${i}" ${locked ? 'checked disabled' : ''}>
                    第 ${fillBlankNumber(paper, i)} 题
                    <span class="ml-auto text-xs">${locked ? '已提交' : '未作答'}</span>
                  </label>`).join('')}
              </div>
              <div class="flex items-center justify-between gap-2 flex-wrap">
                <span id="fbSelectionCount" aria-live="polite" class="text-xs text-gray-500"></span>
                <button type="button" id="fbConfirmBtn" disabled class="px-4 py-2 rounded-lg text-sm font-medium bg-primary text-white disabled:bg-gray-200 disabled:text-gray-400 disabled:cursor-not-allowed">
                  <i class="fa fa-check mr-1"></i>确认提交</button>
              </div>
            </div>
          </div>
          <p id="fbConfirmedBadge" class="hidden mt-3 text-center text-sm text-green-700"></p>
        </div>
        <div id="fbReferenceArea" class="hidden min-w-0 border rounded-lg p-3 bg-green-50"></div>
      </div>
      <div id="fbScoreArea" class="hidden mt-5 border rounded-lg">
        <div class="bg-gray-50 p-3 border-b flex flex-wrap justify-between items-center gap-2">
          <h5 class="font-bold text-gray-800">自评打分</h5>
          <span id="fbCurrentScoreDisplay" class="text-primary font-bold"></span>
        </div>
        <div id="fbQuestionJudgments" class="grid md:grid-cols-2 gap-3 p-3"></div>
      </div>
    </div>`;

  const byId = id => section.querySelector('#' + id);
  const picker = byId('fbUploadInput');
  const choices = Array.from(section.querySelectorAll('.fb-answered-checkbox:not(:disabled)'));
  const confirmBtn = byId('fbConfirmBtn');
  const selectAll = byId('fbSelectAllBtn');
  const scores = byId('fbQuestionJudgments');

  function refreshSelection() {
    const selected = choices.filter(box => box.checked).length;
    for (const box of choices) {
      const label = box.parentElement;
      label.querySelector('span').textContent = box.checked ? '已作答' : '未作答';
      label.classList.toggle('bg-indigo-50', box.checked);
      label.classList.toggle('border-indigo-400', box.checked);
      label.classList.toggle('text-indigo-700', box.checked);
    }
    selectAll.textContent = selected === choices.length ? '取消全选' : '全选';
    byId('fbSelectionCount').textContent = selected ? `本次已选 ${selected} 题` : '至少勾选一道题';
    confirmBtn.disabled = !selected || uploading || confirmedNow || uploadedFbImages.length <= previousImageCount;
  }

  function updateScore() {
    fbSelfScore = fbJudgments.reduce((sum, value, i) => sum + (fbAnswered[i] ? Number(value) || 0 : 0), 0);
    byId('fbCurrentScoreDisplay').textContent = `当前得分: ${fbSelfScore} / ${total}`;
  }

  function renderReview() {
    const hasImages = uploadedFbImages.length > 0;
    const needsPhoto = hasPrevious && uploadedFbImages.length <= previousImageCount;
    byId('fbUploadStep').classList.toggle('hidden', hasImages);
    byId('fbGradingStep').classList.toggle('hidden', !hasImages);
    byId('fbStudentImagesContainer').innerHTML = uploadedFbImages.map(url =>
      `<img src="${escapeHtmlText(url)}" alt="答卷照片" class="w-full rounded object-contain border cursor-pointer" onclick="showImagePreview(this.src)">`).join('');
    byId('fbActionButtons').classList.toggle('hidden', confirmedNow || !choices.length);
    byId('fbReuploadBtn').classList.toggle('hidden', hasPrevious);
    byId('fbSelection').classList.toggle('hidden', needsPhoto);
    byId('fbContinueHint').classList.toggle('hidden', !needsPhoto);
    byId('fbConfirmedBadge').classList.toggle('hidden', !fbIsConfirmed);
    byId('fbConfirmedBadge').textContent = `已确认 ${fbAnswered.filter(Boolean).length} 题`;
    refreshSelection();
    updateScore();
    if (!fbIsConfirmed) return;
    byId('fbReviewGrid').classList.add('md:grid-cols-2');
    byId('fbReferenceArea').classList.remove('hidden');
    byId('fbReferenceArea').innerHTML = '<h5 class="text-center font-bold mb-2 text-green-700">参考答案</h5>' +
      fillBlankReferenceHtml(paper, fbAnswered);
    byId('fbScoreArea').classList.remove('hidden');
    scores.innerHTML = fbAnswered.map((done, i) => {
      if (!done) return '';
      const points = fillBlankPoints(paper, i);
      return `<label class="flex items-center justify-between gap-2 border rounded-lg p-3 text-sm">
        <span>第 ${fillBlankNumber(paper, i)} 题（满分 ${points} 分）${previous[i] ? ' · 已提交' : ''}</span>
        <input class="fb-score-input w-20 px-2 py-1 border rounded text-center font-bold disabled:bg-gray-100 disabled:text-gray-500" type="number" min="0" max="${points}" step="0.5" data-index="${i}" value="${fbJudgments[i]}" ${previous[i] ? 'disabled' : ''}>
      </label>`;
    }).join('');
  }

  byId('fbAnswerChoices').onchange = refreshSelection;
  selectAll.onclick = () => {
    const select = choices.some(box => !box.checked);
    choices.forEach(box => { box.checked = select; });
    refreshSelection();
  };
  confirmBtn.onclick = () => {
    if (confirmBtn.disabled || !choices.some(box => box.checked)) return;
    const selected = choices.filter(box => box.checked).map(box => Number(box.dataset.index));
    const numbers = selected.map(i => fillBlankNumber(paper, i)).join('、');
    if (!confirm(`确认提交第 ${numbers} 题？确认后不能再修改本次答卷图片和题号。`)) return;
    for (const i of selected) {
      fbAnswered[i] = true;
      fbJudgments[i] = 0;
    }
    confirmedFbImages = [...uploadedFbImages];
    choices.forEach(box => { box.disabled = true; });
    selectAll.disabled = true;
    confirmedNow = fbIsConfirmed = true;
    renderReview();
    updateNavButtons();
  };
  scores.oninput = event => {
    const input = event.target;
    const index = Number(input.dataset.index);
    if (input.disabled || !fbAnswered[index]) return;
    const value = Math.min(Number(input.max), Math.max(0, Number(input.value) || 0));
    if (Number(input.value) !== value) input.value = value;
    fbJudgments[index] = value;
    updateScore();
  };

  const uploadButtons = [byId('fbUploadStep'), byId('fbAppendImageBtn'), byId('fbReuploadBtn')];
  for (const button of uploadButtons) {
    button.onclick = () => {
      replacing = button.id === 'fbReuploadBtn';
      picker.click();
    };
  }
  picker.onchange = async () => {
    const files = Array.from(picker.files);
    picker.value = '';
    if (!files.length || uploading || confirmedNow) return;
    uploading = true;
    picker.disabled = true;
    updateNavButtons();
    uploadButtons.forEach(button => { button.disabled = true; });
    refreshSelection();
    const status = byId('fbUploadStatus');
    try {
      const images = [];
      for (const file of files) {
        status.textContent = `正在上传第 ${images.length + 1} / ${files.length} 张照片…`;
        const result = await fetchJson('/api/v1/upload/image', { image: await getBase64(file) }, 'POST');
        if (!result?.url) throw new Error('上传失败');
        if (!picker.isConnected) return;
        images.push(result.url);
      }
      if (replacing) choices.forEach(box => { box.checked = false; });
      uploadedFbImages = replacing ? images : uploadedFbImages.concat(images);
      status.textContent = '';
      renderReview();
    } catch {
      status.textContent = '图片上传失败，请重试。';
    } finally {
      uploading = false;
      if (picker.isConnected) {
        picker.disabled = false;
        uploadButtons.forEach(button => { button.disabled = false; });
        refreshSelection();
        updateNavButtons();
      }
    }
  };
  renderReview();
}
