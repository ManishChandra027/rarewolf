import { useEffect, useState } from "react";

const cooldownSeconds = 60;
const key = (type, email) => `otp:${type}:${email.trim().toLowerCase()}`;

export function startOtpCooldown(type, email) {
  const deadline = Date.now() + cooldownSeconds * 1000;
  try {
    sessionStorage.setItem(key(type, email), String(deadline));
  } catch {
    // The in-page timer still works when browser storage is blocked.
  }
  return cooldownSeconds;
}

function remaining(type, email) {
  try {
    const deadline = Number(sessionStorage.getItem(key(type, email)));
    return Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  } catch {
    return 0;
  }
}

export default function useOtpCooldown(type, email = "") {
  const [seconds, setSeconds] = useState(() => remaining(type, email));

  useEffect(() => {
    if (!seconds) return;
    const timer = setTimeout(() => setSeconds(seconds - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds]);

  const start = (address = email) => setSeconds(startOtpCooldown(type, address));
  const resume = (address) => {
    const left = remaining(type, address);
    setSeconds(left);
    return left > 0;
  };
  return { seconds, start, resume };
}
