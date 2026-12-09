import { useRouter } from 'expo-router'
import { OnboardingScreen } from '../features/onboarding/onboarding-screen'

export default function OnboardingRoute() {
  const router = useRouter()
  return <OnboardingScreen onDone={() => router.replace('/')} />
}
