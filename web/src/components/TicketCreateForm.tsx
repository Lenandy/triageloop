import { useId, useState, type FormEvent } from 'react';
import { ApiError, createTicket, toErrorMessage } from '../lib/api';
import type { Ticket, TicketChannel } from '../lib/types';
import { Alert, Button, Card, INPUT_CLASS, LABEL_CLASS, SELECT_CLASS, TEXTAREA_CLASS } from './ui';

interface TicketCreateFormProps {
  onCreated: (ticket: Ticket) => void;
  onCancel?: () => void;
  defaultMessage?: string;
}

const CHANNEL_OPTIONS: ReadonlyArray<{ value: TicketChannel; label: string }> = [
  { value: 'portal', label: '门户（portal）' },
  { value: 'email', label: '邮件（email）' },
  { value: 'chat', label: '在线聊天（chat）' },
  { value: 'phone', label: '电话（phone）' },
];

export function TicketCreateForm({ onCreated, onCancel, defaultMessage = '' }: TicketCreateFormProps) {
  const uid = useId();
  const messageId = `${uid}-message`;
  const userId = `${uid}-user`;
  const deviceId = `${uid}-device`;
  const channelId = `${uid}-channel`;

  const [message, setMessage] = useState(defaultMessage);
  const [user, setUser] = useState('');
  const [device, setDevice] = useState('');
  const [channel, setChannel] = useState<TicketChannel>('portal');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) {
      return;
    }
    const trimmedMessage = message.trim();
    if (!trimmedMessage) {
      setError('请填写工单消息后再提交');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const created = await createTicket({
        message: trimmedMessage,
        ...(user.trim() ? { userId: user.trim() } : {}),
        ...(device.trim() ? { deviceId: device.trim() } : {}),
        channel,
      });
      setMessage('');
      setUser('');
      setDevice('');
      setChannel('portal');
      onCreated(created);
    } catch (submitError) {
      if (submitError instanceof ApiError && submitError.status === 403) {
        setError(`当前角色无权创建工单（HTTP 403，viewer 为只读角色）：${toErrorMessage(submitError)}`);
      } else {
        setError(toErrorMessage(submitError));
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Card
      title="新建工单"
      subtitle="仅创建工单记录，不会自动触发模型运行"
      padding="md"
    >
      <form className="space-y-3" onSubmit={(event) => void handleSubmit(event)} noValidate>
        <div>
          <label className={LABEL_CLASS} htmlFor={messageId}>
            工单消息 <span className="text-rose-600">*</span>
          </label>
          <textarea
            id={messageId}
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={3}
            placeholder="例如：账号被锁了，工号 U1008"
            disabled={submitting}
            className={`${TEXTAREA_CLASS} mt-1.5`}
            required
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div>
            <label className={LABEL_CLASS} htmlFor={userId}>工号（可选）</label>
            <input
              id={userId}
              value={user}
              onChange={(event) => setUser(event.target.value)}
              placeholder="U1008"
              disabled={submitting}
              className={`${INPUT_CLASS} mt-1 font-mono`}
            />
          </div>
          <div>
            <label className={LABEL_CLASS} htmlFor={deviceId}>设备（可选）</label>
            <input
              id={deviceId}
              value={device}
              onChange={(event) => setDevice(event.target.value)}
              placeholder="D-1008"
              disabled={submitting}
              className={`${INPUT_CLASS} mt-1 font-mono`}
            />
          </div>
        </div>

        <div>
          <label className={LABEL_CLASS} htmlFor={channelId}>渠道</label>
          <select
            id={channelId}
            value={channel}
            onChange={(event) => setChannel(event.target.value as TicketChannel)}
            disabled={submitting}
            className={`${SELECT_CLASS} mt-1`}
          >
            {CHANNEL_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {error ? (
          <Alert tone="error" live>{error}</Alert>
        ) : null}

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button type="submit" variant="primary" loading={submitting} icon="plus" className="flex-1">
            {submitting ? '创建中…' : '创建工单'}
          </Button>
          {onCancel ? (
            <Button variant="ghost" onClick={onCancel} disabled={submitting}>
              收起
            </Button>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
