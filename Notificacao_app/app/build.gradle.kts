import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// assinatura/assinatura.properties (fora do git): arquivo, senha e apelido.
val assinatura = Properties().apply {
    val f = rootProject.file("assinatura/assinatura.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "br.com.wiptelecomunicacoes.chamados"
    compileSdk = 35

    defaultConfig {
        applicationId = "br.com.wiptelecomunicacoes.chamados"
        minSdk = 26
        targetSdk = 34
        versionCode = 5
        versionName = "1.4.0"
    }

    signingConfigs {
        if (assinatura.isNotEmpty()) {
            create("release") {
                storeFile = rootProject.file("assinatura/${assinatura.getProperty("arquivo")}")
                storePassword = assinatura.getProperty("senha")
                keyAlias = assinatura.getProperty("apelido")
                keyPassword = assinatura.getProperty("senha")
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ".debug"
            // 10.0.2.2 = este PC visto de dentro do emulador. Celular na rede: -PapiUrl=http://IP:3000/api
            val api = (project.findProperty("apiUrl") as String?) ?: "http://10.0.2.2:3000/api"
            buildConfigField("String", "API_URL", "\"$api\"")
        }
        release {
            buildConfigField("String", "API_URL", "\"https://wipdiversos.wiptelecomunicacoes.com.br/api\"")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
