import { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { formatCurrency, formatNumber } from '../lib/api.ts';

interface AnimatedCounterProps {
  value: number;
  mode?: 'number' | 'currency';
  durationMs?: number;
}

export function AnimatedCounter({
  value,
  mode = 'number',
  durationMs = 450,
}: AnimatedCounterProps) {
  const prefersReduced = useReducedMotion();
  const [displayValue, setDisplayValue] = useState(value);
  const prevValueRef = useRef(value);

  useEffect(() => {
    if (prefersReduced) {
      setDisplayValue(value);
      prevValueRef.current = value;
      return;
    }

    const startVal = prevValueRef.current;
    const endVal = value;
    if (startVal === endVal) return;

    let frameId = 0;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      // Cubic ease-out
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = startVal + (endVal - startVal) * eased;
      setDisplayValue(current);

      if (progress < 1) {
        frameId = requestAnimationFrame(step);
      } else {
        setDisplayValue(endVal);
        prevValueRef.current = endVal;
      }
    };

    frameId = requestAnimationFrame(step);
    return () => {
      cancelAnimationFrame(frameId);
      prevValueRef.current = endVal;
    };
  }, [value, durationMs, prefersReduced]);

  if (mode === 'currency') {
    return <>{formatCurrency(displayValue)}</>;
  }
  const formattedVal = Number.isInteger(value)
    ? Math.round(displayValue)
    : Math.round((displayValue + Number.EPSILON) * 1000) / 1000;
  return <>{formatNumber(formattedVal)}</>;
}
