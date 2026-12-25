/** 轻量跨页面状态通知（不引入状态管理库）。 */

export const APPROVALS_CHANGED_EVENT = 'triageloop:approvals-changed';

/** 当审批被决定、恢复或工单运行结束后触发，侧边栏角标与总览可据此刷新。 */
export function notifyApprovalsChanged(): void {
  if (typeof window === 'undefined') {
    return;
  }
  window.dispatchEvent(new Event(APPROVALS_CHANGED_EVENT));
}
