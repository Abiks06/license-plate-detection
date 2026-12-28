import { useEffect, useState } from 'react';

type Message = { text: string; action?: { label: string; run(): void } };
let show: (m: Message) => void = () => {};
export const toast = (m: Message) => show(m);

export function ToastHost() {
  const [message, setMessage] = useState<Message & { key: number }>();
  useEffect(() => {
    show = (m) => setMessage({ ...m, key: Date.now() });
    return () => { show = () => {}; };
  }, []);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(undefined), 8000);
    return () => clearTimeout(t);
  }, [message]);
  return (
    <div className="toast-host" role="status">
      {message && (
        <div className="toast" key={message.key}>
          {message.text}
          {message.action && (
            <button onClick={() => { message.action!.run(); setMessage(undefined); }}>{message.action.label}</button>
          )}
        </div>
      )}
    </div>
  );
}
