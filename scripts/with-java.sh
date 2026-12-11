#!/bin/sh
# Resolves a JDK (Android Studio JBR, Homebrew OpenJDK 17, or system JVM) and
# execs the given command with JAVA_HOME + PATH set — gradlew needs a real
# JVM and macOS ships a stub /usr/bin/java that prints an error instead.
set -e

if [ -z "$JAVA_HOME" ]; then
  for candidate in \
    "/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/usr/local/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home" \
    "/Applications/Android Studio.app/Contents/jbr/Contents/Home" \
    "$HOME/Library/Java/JavaVirtualMachines"/*/Contents/Home \
    "/Library/Java/JavaVirtualMachines"/*/Contents/Home; do
    if [ -x "$candidate/bin/java" ]; then
      export JAVA_HOME="$candidate"
      break
    fi
  done
fi

if [ -z "$JAVA_HOME" ] || [ ! -x "$JAVA_HOME/bin/java" ]; then
  echo "❌ No JDK found. Install one with: brew install openjdk@17" >&2
  exit 1
fi

export PATH="$JAVA_HOME/bin:$PATH"
exec "$@"
