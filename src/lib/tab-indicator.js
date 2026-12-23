// Keep the active mark aligned when labels wrap, translate or resize. Moving the
// tab strip itself keeps the surrounding report and its scroll position still.
export function trackActiveTab(list) {
  const view = list.ownerDocument.defaultView;
  let previous = null;
  function measure() {
    const tab = list.querySelector('[role="tab"][aria-selected="true"]');
    if (!tab || !tab.getClientRects().length || list.getAttribute('aria-orientation') === 'vertical') {
      delete list.dataset.indicatorReady;
      previous = null;
      return;
    }
    const box = list.getBoundingClientRect();
    const selected = tab.getBoundingClientRect();
    const left = selected.left - box.left - list.clientLeft;
    const inset = Math.min(12, selected.width / 4);
    list.style.setProperty('--tab-left', (left + list.scrollLeft + inset) + 'px');
    list.style.setProperty('--tab-top', (selected.bottom - box.top - list.clientTop + list.scrollTop - 3) + 'px');
    list.style.setProperty('--tab-width', (selected.width - 2 * inset) + 'px');
    list.dataset.indicatorReady = 'true';
    if (previous !== tab && list.scrollWidth > list.clientWidth) {
      const overflow = left < 0 ? left : Math.max(0, left + selected.width - list.clientWidth);
      if (overflow) list.scrollBy({left:overflow, behavior:previous && view.matchMedia('(prefers-reduced-motion: no-preference)').matches ? 'smooth' : 'instant'});
    }
    previous = tab;
  }
  const resize = view.ResizeObserver && new view.ResizeObserver(measure);
  function observeSize() {
    if (!resize) return;
    resize.disconnect();
    resize.observe(list);
    list.querySelectorAll('[role="tab"]').forEach(tab => resize.observe(tab));
  }
  const changes = new view.MutationObserver(records => {
    if (records.some(record => record.type === 'childList')) observeSize();
    measure();
  });
  observeSize();
  measure();
  changes.observe(list, {subtree:true, childList:true, attributes:true, attributeFilter:['aria-selected','aria-orientation']});
  return () => {
    changes.disconnect();
    resize?.disconnect();
  };
}
