import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const problems = []
const browserGlobals = new Set(['window', 'document', 'localStorage'])
const networkGlobals = new Set(['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon'])
const taroNetworkApis = new Set(['request', 'uploadFile', 'downloadFile', 'connectSocket'])
const shared = ['domain', 'pages', 'services']

function scan(directory, domain) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      scan(filename, domain)
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      const source = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true)
      const taroBindings = new Set()
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) ||
            !ts.isStringLiteral(statement.moduleSpecifier) ||
            statement.moduleSpecifier.text !== '@tarojs/taro') continue
        const clause = statement.importClause
        if (clause?.name) taroBindings.add(clause.name.text)
        if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings)) {
          taroBindings.add(clause.namedBindings.name.text)
        }
        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const specifier of clause.namedBindings.elements) {
            if (taroNetworkApis.has((specifier.propertyName ?? specifier.name).text)) {
              problems.push(`${filename}: shared app code must remain local-first`)
            }
          }
        }
      }
      function visit(node) {
        let module
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
          module = node.moduleSpecifier
        } else if (ts.isCallExpression(node) &&
            (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
             (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
          module = node.arguments[0]
        }
        if (domain && module &&
            (!ts.isStringLiteralLike(module) || !module.text.startsWith('.') ||
             path.relative('src/domain', path.resolve(path.dirname(filename), module.text)).startsWith('..'))) {
          problems.push(`${filename}: domain dependencies must stay in src/domain`)
        }
        if (ts.isIdentifier(node) && browserGlobals.has(node.text)) {
          const parent = node.parent
          const qualified = ts.isPropertyAccessExpression(parent) && parent.name === node
          const dataKey = ts.isPropertyAssignment(parent) && parent.name === node
          if ((!qualified && !dataKey) || (qualified && parent.expression.getText(source) === 'globalThis')) {
            problems.push(`${filename}: use Taro instead of ${node.text}`)
          }
        }
        if (ts.isIdentifier(node) && networkGlobals.has(node.text) &&
            !(ts.isPropertyAssignment(node.parent) && node.parent.name === node)) {
          problems.push(`${filename}: shared app code cannot use ${node.text}`)
        }
        if (ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) &&
            taroBindings.has(node.expression.text) && taroNetworkApis.has(node.name.text)) {
          problems.push(`${filename}: shared app code cannot use Taro.${node.name.text}`)
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }
  }
}

for (const layer of shared) scan(path.join('src', layer), layer === 'domain')
if (problems.length) {
  console.error(problems.join('\n'))
  process.exitCode = 1
}
