import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'

const problems = []
const browserGlobals = new Set(['window', 'document', 'localStorage'])
const shared = ['domain', 'pages', 'services']

function scan(directory, domain) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) {
      scan(filename, domain)
    } else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith('.test.ts')) {
      const source = ts.createSourceFile(filename, readFileSync(filename, 'utf8'), ts.ScriptTarget.Latest, true)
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
