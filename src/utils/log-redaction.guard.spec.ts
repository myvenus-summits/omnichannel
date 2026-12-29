import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import * as ts from 'typescript';

/**
 * 패키지의 모든 로거 호출을 읽어, 고객 정보가 들어 있는 값을 가리지 않고 넘기는 곳을 찾는다 (MD-772).
 *
 * 로그 한 줄이 새로 생길 때마다 테스트를 기억해 붙이기는 어렵다. 값의 이름으로 보는 검사라 완전하지는 않다 —
 * 새 이름의 변수에 번호를 담으면 못 잡는다. 그런 값이 생기면 SENSITIVE 에 더한다.
 */
const SRC = join(__dirname, '..');
const SANITIZERS = new Set(['maskIdentifier', 'maskMessageId', 'redactDigits', 'redactError', 'errorText', 'tailOf', 'Object.keys']);
const ERRORS = new Set(['error', 'err', 'e', 'mediaError', 'storeError']);
const SENSITIVE = new Set([
  ...ERRORS,
  ...['errorMessage', 'errorBody', 'errorText', 'payload', 'body'],
  ...['contactIdentifier', 'contactName', 'channelConversationId', 'senderName', 'username', 'reactedBy', 'userId', 'to', 'from', 'customerNumber', 'recipientIdentifier'],
  ...['contentText', 'lastMessagePreview'],
  ...['channelMessageId', 'targetMessageId', 'newId'],
]);
/** 병원 · 템플릿 이름만 다루는 관리 기능 — 고객 정보가 지나가지 않는다. */
const EXEMPT = new Set(['services/master-template.service.ts']);

function findUnredacted(source: string, file = 'x.ts'): string[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];

  const inspectValue = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      if (SANITIZERS.has(node.expression.getText(sf))) return;
      node.arguments.forEach(inspectValue);
      if (ts.isPropertyAccessExpression(node.expression)) inspectValue(node.expression.expression);
      return;
    }
    if (ts.isPropertyAccessExpression(node)) {
      const owner = node.expression;
      const ofError = ts.isIdentifier(owner) && ERRORS.has(owner.text) && ['message', 'stack'].includes(node.name.text);
      const senderId = /(^|\.)(sender|from|recipient)$/.test(owner.getText(sf)) && node.name.text === 'id';
      if (ofError || senderId || SENSITIVE.has(node.name.text)) report(node);
      return;
    }
    if (ts.isIdentifier(node)) {
      if (SENSITIVE.has(node.text)) report(node);
      return;
    }
    ts.forEachChild(node, inspectValue);
  };
  const report = (node: ts.Node) =>
    found.push(`${file}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1} ${node.getText(sf)}`);

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && /(logger|console)\??\.(log|warn|error|debug|verbose|fatal)$/i.test(node.expression.getText(sf))) {
      node.arguments.forEach(inspectValue);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const sourceFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') && !path.endsWith('.spec.ts') ? [path] : [];
  });

describe('로그 가림 검사 (MD-772)', () => {
  it('패키지 로그에 가리지 않은 고객 정보 · 오류 원문이 없다', () => {
    const files = sourceFiles(SRC);
    const logging = files.filter((path) => readFileSync(path, 'utf8').includes('this.logger.'));
    // 파일을 못 읽어 0건이 되는 일을 막는다.
    expect(logging.length).toBeGreaterThanOrEqual(10);

    const found = files
      .filter((path) => !EXEMPT.has(relative(SRC, path)))
      .flatMap((path) => findUnredacted(readFileSync(path, 'utf8'), relative(SRC, path)));
    expect(found).toEqual([]);
  });

  it.each([
    ["this.logger.error('실패', error)", 'error'],
    ['this.logger.warn(`실패: ${error}`)', 'error'],
    ['this.logger.error(`실패: ${error.message}`, error.stack)', 'error.message'],
    ["this.logger.error('실패', result.error)", 'result.error'],
    ['this.logger.log(`보냄 ${JSON.stringify(payload)}`)', 'payload'],
    ['this.logger.log(`저장 ${event.message.channelMessageId}`)', 'event.message.channelMessageId'],
    ['this.logger.log(`sender=${event.sender.id}`)', 'event.sender.id'],
    ["this.logger.log(`@${data.username ?? 'n/a'}`)", 'data.username'],
    ['logger.log(`${ok ? to : 1}`)', 'to'],
  ])('잡는다: %s', (code, expected) => {
    expect(findUnredacted(code)).toContain(`x.ts:1 ${expected}`);
  });

  it.each([
    "this.logger.error('실패', redactError(error))",
    'this.logger.log(`저장 ${maskMessageId(event.message.channelMessageId)} in ${conversation.id}`)',
    'this.logger.warn(`모르는 형식 (${Object.keys((payload as object) ?? {}).join(",")})`)',
    'this.logger.log(`메시지 ${message.id}: ${response.status}`)',
    'other.error(error)',
  ])('통과시킨다: %s', (code) => {
    expect(findUnredacted(code)).toEqual([]);
  });
});
