/**
 * Secure glob pattern matching utility for API route protection
 *
 * Supports:
 * - '*'  : Single path segment wildcard (matches one directory level)
 * - '**' : Multi-path segment wildcard (matches zero or more directory levels)
 *
 * Security features:
 * - Validates patterns to prevent bypass attacks
 * - Enforces complexity limits
 * - Prevents matching system/critical paths
 */

/**
 * Check if a path matches a glob pattern
 * @param pattern - The glob pattern to match against
 * @param path - The actual path to test
 * @returns boolean indicating if path matches pattern
 */
export function matchesPattern(pattern: string, path: string): boolean {
  // Handle exact matches first (no wildcards)
  if (!pattern.includes('*')) {
    return pattern === path
  }

  return matchSegments(pattern.split('/'), path.split('/'))
}

/**
 * Match path segments against pattern segments without backtracking.
 *
 * Tracks the set of pattern positions reachable after each path segment, so the
 * work is (path segments) x (pattern segments): linear in the path for any
 * pattern. Segments are compared as plain strings, so any character, including
 * decoded line breaks, is matched like any other.
 *
 * - '**' matches zero or more segments (empty ones included)
 * - '*' matches exactly one non-empty segment
 * - anything else matches only itself
 */
function matchSegments(pattern: string[], segments: string[]): boolean {
  const size = pattern.length
  let reachable = new Uint8Array(size + 1)
  reachable[0] = 1
  skipEmptyDoubleStars(pattern, reachable)

  for (const segment of segments) {
    const next = new Uint8Array(size + 1)
    let anyReachable = false
    for (let i = 0; i < size; i++) {
      if (!reachable[i]) continue
      const part = pattern[i]
      if (part === '**') {
        next[i] = 1
        anyReachable = true
      }
      else if (part === '*' ? segment !== '' : part === segment) {
        next[i + 1] = 1
        anyReachable = true
      }
    }
    if (!anyReachable) return false
    skipEmptyDoubleStars(pattern, next)
    reachable = next
  }

  return reachable[size] === 1
}

/** A '**' may match no segments at all, so the position after it is reachable too. */
function skipEmptyDoubleStars(pattern: string[], reachable: Uint8Array): void {
  for (let i = 0; i < pattern.length; i++) {
    if (reachable[i] && pattern[i] === '**') {
      reachable[i + 1] = 1
    }
  }
}

/**
 * Validate that a pattern is safe to use
 * @param pattern - The pattern to validate
 * @returns boolean indicating if pattern is safe
 */
export function validatePattern(pattern: string): boolean {
  return patternProblem(pattern) === undefined
}

/**
 * Explain why a pattern is unsafe to use
 * @param pattern - The pattern to check
 * @returns the broken rule, or undefined if the pattern is safe
 */
export function patternProblem(pattern: string): string | undefined {
  // Basic safety checks
  if (!pattern.startsWith('/')) {
    return 'must start with "/"'
  }

  // Count wildcards to prevent excessive complexity
  const starCount = (pattern.match(/\*/g) || []).length
  const doubleStarCount = (pattern.match(/\*\*/g) || []).length

  // Limit total wildcards
  if (starCount > 4) {
    return 'has more than 4 wildcards'
  }

  // Limit double wildcards
  if (doubleStarCount > 2) {
    return 'has more than 2 "**" wildcards'
  }

  // Prevent dangerous patterns that could match system paths
  const dangerousPatterns = [
    '/**', // Matches everything
    '/*', // Too broad for root
    '/**/*', // Redundant and dangerous
    '/api*', // Could match unintended prefixes
    '*/', // Trailing wildcard slash
  ]

  for (const dangerous of dangerousPatterns) {
    if (pattern === dangerous || pattern.startsWith(dangerous)) {
      return `is too broad (starts with "${dangerous}")`
    }
  }

  // Check for invalid consecutive wildcards
  if (pattern.includes('****') || pattern.includes('***')) {
    return 'has 3 or more "*" in a row'
  }

  // Check for invalid wildcard combinations
  if (pattern.includes('**/*/**') || pattern.includes('*/**/*')) {
    return 'mixes "*" and "**" in an ambiguous way'
  }

  // Prevent patterns that could bypass security by matching critical substrings
  if (pattern.includes('**/') && pattern.split('/').length < 3) {
    return 'is a too broad multi-segment match'
  }

  // Ensure pattern has reasonable structure
  const segments = pattern.split('/')
  if (segments.length < 3) {
    return 'needs at least two path segments (e.g. /api/...)'
  }

  // '*' and '**' only work as whole segments; '/api/v*/login' would match nothing
  if (segments.some(segment => segment.includes('*') && segment !== '*' && segment !== '**')) {
    return 'has a "*" inside a path segment (use "*" or "**" as a whole segment)'
  }

  return undefined
}

/**
 * Get specificity score for pattern matching precedence
 * Higher scores mean more specific matches should take precedence
 * @param pattern - The pattern to score
 * @returns numeric specificity score
 */
export function getPatternSpecificity(pattern: string): number {
  if (!pattern.includes('*')) {
    return 100 // Exact matches have highest precedence
  }

  const starCount = (pattern.match(/\*/g) || []).length
  const doubleStarCount = (pattern.match(/\*\*/g) || []).length

  // More specific patterns (fewer wildcards) get higher scores
  // Double wildcards are less specific than single wildcards
  return 50 - (starCount * 5) - (doubleStarCount * 10)
}
