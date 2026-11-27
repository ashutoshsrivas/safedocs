"use client";

import { useCallback, useReducer } from "react";
import type { TemplateDefinition, TemplateElement } from "@/lib/template/schema";

type History = {
  past: TemplateDefinition[];
  present: TemplateDefinition;
  future: TemplateDefinition[];
  lastKey: string | null;
  lastAt: number;
  dirty: boolean;
};

type Action =
  | { type: "set"; definition: TemplateDefinition; record?: boolean; coalesceKey?: string }
  | { type: "record"; before: TemplateDefinition }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "saved" };

const LIMIT = 80;

function reducer(state: History, action: Action): History {
  switch (action.type) {
    case "set": {
      if (action.record === false) return { ...state, present: action.definition, dirty: true };
      const now = Date.now();
      const coalesce = action.coalesceKey !== undefined && action.coalesceKey === state.lastKey && now - state.lastAt < 1200;
      return {
        past: coalesce ? state.past : [...state.past, state.present].slice(-LIMIT),
        present: action.definition,
        future: [],
        lastKey: action.coalesceKey ?? null,
        lastAt: now,
        dirty: true,
      };
    }
    case "record":
      return { ...state, past: [...state.past, action.before].slice(-LIMIT), future: [], lastKey: null, dirty: true };
    case "undo": {
      const prev = state.past.at(-1);
      if (!prev) return state;
      return { ...state, past: state.past.slice(0, -1), present: prev, future: [state.present, ...state.future], lastKey: null, dirty: true };
    }
    case "redo": {
      const next = state.future[0];
      if (!next) return state;
      return { ...state, past: [...state.past, state.present], present: next, future: state.future.slice(1), lastKey: null, dirty: true };
    }
    case "saved":
      return { ...state, dirty: false };
  }
}

export function useDefinitionHistory(initial: TemplateDefinition) {
  const [state, dispatch] = useReducer(reducer, {
    past: [],
    present: initial,
    future: [],
    lastKey: null,
    lastAt: 0,
    dirty: false,
  });

  const set = useCallback(
    (definition: TemplateDefinition, opts: { record?: boolean; coalesceKey?: string } = {}) =>
      dispatch({ type: "set", definition, ...opts }),
    [],
  );

  return {
    definition: state.present,
    dirty: state.dirty,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
    set,
    record: (before: TemplateDefinition) => dispatch({ type: "record", before }),
    undo: () => dispatch({ type: "undo" }),
    redo: () => dispatch({ type: "redo" }),
    markSaved: () => dispatch({ type: "saved" }),
  };
}

export function updateElement(def: TemplateDefinition, id: string, patch: Partial<TemplateElement>): TemplateDefinition {
  return {
    ...def,
    elements: def.elements.map((el) => (el.id === id ? ({ ...el, ...patch } as TemplateElement) : el)),
  };
}

export function round(v: number, step = 0.1): number {
  return Math.round(v / step) * step;
}
