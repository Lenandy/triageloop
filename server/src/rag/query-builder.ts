import type {
  Ticket,
  TicketAssessment,
  TicketCategory,
} from '../contracts';

const CATEGORY_QUERY_TERMS: Record<TicketCategory, string> = {
  account_lock: '账号锁定 解锁 密码 工号 账号被锁',
  vpn_issue: 'VPN 无法连接 连不上 排查 服务状态 设备 客户端',
  software_access: '软件安装 权限申请 审批 软件 权限',
  out_of_scope: '范围外 人工升级',
};

export function buildRetrievalQuery(
  ticket: Ticket,
  assessment: TicketAssessment,
): string {
  return [
    assessment.category,
    CATEGORY_QUERY_TERMS[assessment.category],
    assessment.summary,
    ticket.message,
    ticket.userId,
    ticket.deviceId,
    ...assessment.missingInfo,
  ]
    .filter(
      (part): part is string =>
        typeof part === 'string' && part.trim().length > 0,
    )
    .map((part) => part.trim())
    .join(' ')
    .trim();
}
