import { useState, type FormEvent } from 'react';
import { createTicket, toErrorMessage } from '../lib/api';
import type { Ticket, TicketChannel } from '../lib/types';

interface TicketCreateFormProps {
  onCreated: (ticket: Ticket) => void;
}

const CHANNEL_OPTIONS: ReadonlyArray<{ value: TicketChannel; label: string }> =
  [
    { value: 'portal', label: '门户' },
    { value: 'email', label: '邮件' },
    { value: 'chat', label: '在线聊天' },
    { value: 'phone', label: '电话' },
  ];

export function TicketCreateForm({ onCreated }: TicketCreateFormProps) {
  const [message, setMessage] = useState('');
  const [userId, setUserId] = useState('');
  const [deviceId, setDeviceId] = useState('');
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
        ...(userId.trim() ? { userId: userId.trim() } : {}),
        ...(deviceId.trim() ? { deviceId: deviceId.trim() } : {}),
        channel,
      });
      setMessage('');
      setUserId('');
      setDeviceId('');
      setChannel('portal');
      onCreated(created);
    } catch (submitError) {
      setError(toErrorMessage(submitError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <h2 className="mb-3 text-sm font-semibold text-slate-900">新建工单</h2>
      <form className="space-y-3" onSubmit={handleSubmit} noValidate>
        <div>
          <label
            className="mb-1 block text-xs font-medium text-slate-700"
            htmlFor="ticket-message"
          >
            工单消息 <span className="text-rose-600">*</span>
          </label>
          <textarea
            id="ticket-message"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            rows={3}
            placeholder="例如：账号被锁了，工号 U1008"
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-900"
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <label
              className="mb-1 block text-xs font-medium text-slate-700"
              htmlFor="ticket-user"
            >
              工号（可选）
            </label>
            <input
              id="ticket-user"
              value={userId}
              onChange={(event) => setUserId(event.target.value)}
              placeholder="U1008"
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-900"
            />
          </div>
          <div>
            <label
              className="mb-1 block text-xs font-medium text-slate-700"
              htmlFor="ticket-device"
            >
              设备（可选）
            </label>
            <input
              id="ticket-device"
              value={deviceId}
              onChange={(event) => setDeviceId(event.target.value)}
              placeholder="D-1008"
              className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-900"
            />
          </div>
        </div>

        <div>
          <label
            className="mb-1 block text-xs font-medium text-slate-700"
            htmlFor="ticket-channel"
          >
            渠道
          </label>
          <select
            id="ticket-channel"
            value={channel}
            onChange={(event) =>
              setChannel(event.target.value as TicketChannel)
            }
            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-slate-900"
          >
            {CHANNEL_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        {error ? (
          <p className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-md bg-slate-900 px-3 py-2 text-sm font-medium text-white transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? '创建中…' : '创建工单'}
        </button>
      </form>
    </section>
  );
}
