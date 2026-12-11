// Status: run locally
// Reads one lower-case word per line on stdin and prints the words that macOS NSSpellChecker
// accepts in at least one of the languages given as arguments. Words the user taught the spell
// checker ("Learn Spelling") are not printed, so the output does not depend on this Mac's user.
// Used by scripts/word-list.mjs. Usage: swift scripts/spellcheck.swift en en_GB < words.txt
import AppKit

let checker = NSSpellChecker.shared
checker.automaticallyIdentifiesLanguages = false
let languages = Array(CommandLine.arguments.dropFirst())

/// The words of `chunk` (one per line) that `language` accepts: one spell-check call per chunk.
func accepted(_ chunk: [String], _ language: String) -> [String] {
  let text = chunk.joined(separator: "\n") as NSString
  checker.setLanguage(language)
  let flagged = Set(
    checker.check(
      text as String, range: NSRange(location: 0, length: text.length),
      types: NSTextCheckingResult.CheckingType.spelling.rawValue, options: nil,
      inSpellDocumentWithTag: 0, orthography: nil, wordCount: nil
    ).map { text.substring(with: $0.range) })
  return chunk.filter { !flagged.contains($0) }
}

var chunk: [String] = []
func flush() {
  var known = Set<String>()
  for language in languages { known.formUnion(accepted(chunk, language)) }
  for word in chunk where known.contains(word) && !checker.hasLearnedWord(word) { print(word) }
  chunk = []
}
while let word = readLine() {
  chunk.append(word)
  if chunk.count == 2000 { flush() }
}
flush()
