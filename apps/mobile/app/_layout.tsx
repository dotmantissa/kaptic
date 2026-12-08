import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { MobileWalletProvider } from '@wallet-ui/react-native-web3js'
import { useFonts } from 'expo-font'
import { publicOrigin } from '@/src/api'
import { theme } from '@/src/theme'

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ InstrumentSans: require('../assets/fonts/instrument-sans.ttf') })
  if (!fontsLoaded && !fontError) return null

  return (
    <MobileWalletProvider
      chain="solana:devnet"
      endpoint="https://api.devnet.solana.com"
      identity={{ name: 'Kaptic', uri: publicOrigin?.startsWith('https:') ? publicOrigin : undefined }}
    >
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.night } }} />
      <StatusBar style="light" />
    </MobileWalletProvider>
  )
}
