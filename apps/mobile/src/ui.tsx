import type { ReactNode } from 'react'
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native'
import type { TextInputProps } from 'react-native'
import { theme } from './theme'

export const typography = StyleSheet.create({
  content: { color: theme.paper, fontSize: 16, lineHeight: 23, fontFamily: 'InstrumentSans' },
  muted: { color: theme.muted },
  error: { color: theme.error },
  estimate: { color: theme.lilac },
  direct: { color: theme.citron, fontWeight: '700' },
  heading: { color: theme.paper, fontFamily: 'InstrumentSans', fontSize: 23, fontWeight: '700', lineHeight: 29 },
})

const styles = StyleSheet.create({
  card: { backgroundColor: theme.panel, borderRadius: 16, padding: 18, gap: 12 },
  control: { gap: 7 },
  value: { fontVariant: ['tabular-nums'] },
  input: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: theme.outline,
    borderRadius: 10,
    backgroundColor: theme.raised,
  },
  button: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.citron,
    backgroundColor: theme.citron,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  secondary: { borderColor: theme.outline, backgroundColor: 'transparent' },
  pressed: { backgroundColor: theme.raised, borderColor: theme.outline },
  buttonText: { color: theme.night, fontWeight: '700', textAlign: 'center' },
  buttonTextSecondary: { color: theme.paper },
})

export function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.card}>
      <Text accessibilityRole="header" style={typography.heading}>
        {title}
      </Text>
      {children}
    </View>
  )
}

export function Action({
  title,
  onPress,
  disabled,
  secondary = false,
}: {
  title: string
  onPress: () => void
  disabled?: boolean
  secondary?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.button, secondary && styles.secondary, (pressed || disabled) && styles.pressed]}
    >
      {({ pressed }) => (
        <Text
          style={[
            typography.content,
            styles.buttonText,
            (secondary || disabled || pressed) && styles.buttonTextSecondary,
          ]}
        >
          {title}
        </Text>
      )}
    </Pressable>
  )
}

export function Field({ label, decimal, ...input }: TextInputProps & { label: string; decimal?: boolean }) {
  return (
    <View style={styles.control}>
      <Text style={typography.content}>{label}</Text>
      <TextInput
        style={[typography.content, styles.input]}
        accessibilityLabel={label}
        autoCorrect={false}
        autoCapitalize="none"
        inputMode={decimal ? 'decimal' : 'text'}
        placeholderTextColor={theme.muted}
        selectionColor={theme.citron}
        maxLength={277}
        {...input}
      />
    </View>
  )
}

export function Fact({ label, value, tone }: { label: string; value: string; tone?: 'estimate' | 'direct' }) {
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`} style={styles.control}>
      <Text style={[typography.content, typography.muted]}>{label}</Text>
      <Text selectable style={[typography.content, styles.value, tone && typography[tone]]}>
        {value}
      </Text>
    </View>
  )
}

export function Note({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return (
    <Text accessibilityLiveRegion="polite" style={[typography.content, error ? typography.error : typography.muted]}>
      {children}
    </Text>
  )
}
