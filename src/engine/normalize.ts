// Status: run locally
// Engine spec section 3: content, normalisation and hash.
import { createHash } from 'node:crypto';

type AdfNode = { type?: unknown; text?: unknown; content?: unknown };

// A node whose children include text or a hard break holds inline content and concatenates it;
// any other node holds blocks and joins them with a newline. Other inline nodes (mention, emoji,
// status, date, cards) carry no text node, so they add nothing either way.
const INLINE = new Set(['text', 'hardBreak']);
// Media is ignored whole, captions included.
const MEDIA = new Set(['media', 'mediaSingle', 'mediaGroup', 'mediaInline']);

function nodeText(node: AdfNode): string {
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  if (typeof node.type === 'string' && MEDIA.has(node.type)) return '';
  const children = Array.isArray(node.content) ? (node.content as AdfNode[]).filter(isNode) : [];
  const inline = children.some((c) => typeof c.type === 'string' && INLINE.has(c.type));
  const parts = children.map(nodeText);
  return inline ? parts.join('') : parts.filter((p) => p !== '').join('\n');
}

function isNode(value: unknown): value is AdfNode {
  return typeof value === 'object' && value !== null;
}

/** Plain text of an Atlassian Document Format description (text nodes only; marks and media ignored). */
export function adfToText(adf: unknown): string {
  if (typeof adf === 'string') return adf; // REST v2 and the seed give plain text
  return isNode(adf) ? nodeText(adf) : '';
}

/** NFKC, every whitespace run to one space, trimmed. */
export function normalizeText(text: string): string {
  return text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
}

/** Hashed content: normalised summary, a newline, normalised description text. */
export function buildContent(summary: string, description: unknown): string {
  return `${normalizeText(summary)}\n${normalizeText(adfToText(description))}`;
}

/** SHA-256 of the content as 64 hex characters. */
export function contentHash(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}
