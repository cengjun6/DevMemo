import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  MAX_LEFT_PANE_RATIO,
  MIN_LEFT_PANE_RATIO,
  clampLeftPaneRatio,
} from '../../domain/models/types';
import { useAppState } from '../context/AppStateContext';

export interface MainLayoutProps {
  leftPane: React.ReactNode;
  rightPane: React.ReactNode;
}

export function MainLayout({ leftPane, rightPane }: MainLayoutProps) {
  const { settings, setLocalLeftPaneRatio, updateSettings } = useAppState();
  const shellRef = useRef<HTMLDivElement | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const latestRatioRef = useRef(settings.layoutLeftPaneRatio);
  latestRatioRef.current = settings.layoutLeftPaneRatio;

  const commitRatio = useCallback(
    (ratio: number) => {
      const clamped = clampLeftPaneRatio(ratio);
      latestRatioRef.current = clamped;
      void updateSettings({ layoutLeftPaneRatio: clamped });
    },
    [updateSettings],
  );

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsResizing(true);
  }, []);

  useEffect(() => {
    if (!isResizing) return;

    const handleMove = (e: PointerEvent) => {
      const shell = shellRef.current;
      if (!shell) return;
      const rect = shell.getBoundingClientRect();
      // Flat full-bleed layout: only account for the 6px splitter gutter
      const availableWidth = rect.width - 6;
      if (availableWidth <= 0) return;
      const rawLeft = e.clientX - rect.left;
      const nextRatio = clampLeftPaneRatio(rawLeft / availableWidth);
      latestRatioRef.current = nextRatio;
      setLocalLeftPaneRatio(nextRatio);
    };

    const handleUp = () => {
      setIsResizing(false);
      commitRatio(latestRatioRef.current);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [isResizing, setLocalLeftPaneRatio, commitRatio]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const next = clampLeftPaneRatio(latestRatioRef.current - 0.01);
        setLocalLeftPaneRatio(next);
        commitRatio(next);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const next = clampLeftPaneRatio(latestRatioRef.current + 0.01);
        setLocalLeftPaneRatio(next);
        commitRatio(next);
      }
    },
    [setLocalLeftPaneRatio, commitRatio],
  );

  const clampedRatio = clampLeftPaneRatio(settings.layoutLeftPaneRatio);
  const leftWidthStyle = `calc((100% - 6px) * ${clampedRatio})`;

  return (
    <div ref={shellRef} className={`app-shell${isResizing ? ' is-resizing' : ''}`}>
      <aside className="pane-tile pane-left" style={{ width: leftWidthStyle }}>
        {leftPane}
      </aside>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整左侧栏宽度"
        aria-valuemin={Math.round(MIN_LEFT_PANE_RATIO * 100)}
        aria-valuemax={Math.round(MAX_LEFT_PANE_RATIO * 1000) / 10}
        aria-valuenow={Math.round(clampedRatio * 1000) / 10}
        tabIndex={0}
        className="splitter-gutter"
        onPointerDown={handlePointerDown}
        onKeyDown={handleKeyDown}
        title="拖拽调整栏宽（范围 25% ~ 33.3%）"
      >
        <div className="splitter-handle" />
      </div>
      <main className="pane-tile pane-right">{rightPane}</main>
    </div>
  );
}
