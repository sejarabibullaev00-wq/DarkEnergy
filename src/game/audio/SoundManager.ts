
import Phaser from 'phaser';

export class SoundManager {
  private scene!: Phaser.Scene;

  private sounds = new Map<string, Phaser.Sound.BaseSound>();
  private music: Phaser.Sound.BaseSound | null = null;

  private sfxVolume = 0.7;
  private musicVolume = 0.4;
  private muted = false;

  // Загружаем WAV-файлы в preload()
  static preload(scene: Phaser.Scene): void {
    scene.load.audio('background', 'assets/audio/background.wav');
    scene.load.audio('flap', 'assets/audio/flap.wav');
    scene.load.audio('death', 'assets/audio/death.wav');
    scene.load.audio('collect', 'assets/audio/collect.wav');
    scene.load.audio('powerup', 'assets/audio/powerup.wav');
    scene.load.audio('level_complete', 'assets/audio/level_complete.wav');
  }

  // Подключаем игровую сцену
  init(scene: Phaser.Scene): void {
    this.scene = scene;
  }

  // Воспроизведение звуковых эффектов
  play(name: string): void {
    if (!this.scene || this.muted) return;

    let sound = this.sounds.get(name);

    if (!sound) {
      sound = this.scene.sound.add(name, {
        volume: this.sfxVolume
      });

      this.sounds.set(name, sound);
    }

    sound.play();
  }

  // Запуск фоновой музыки
  playMusic(name = 'background'): void {
    if (!this.scene) return;

    this.stopMusic();

    this.music = this.scene.sound.add(name, {
      loop: true,
      volume: this.muted ? 0 : this.musicVolume
    });

    this.music.play();
  }

  // Остановка музыки
  stopMusic(): void {
    if (this.music) {
      this.music.stop();
      this.music.destroy();
      this.music = null;
    }
  }

  // Громкость звуковых эффектов
  setSfxVolume(volume: number): void {
    this.sfxVolume = Phaser.Math.Clamp(volume, 0, 1);

    this.sounds.forEach(sound => {
      sound.setVolume(this.sfxVolume);
    });
  }

  // Громкость фоновой музыки
  setMusicVolume(volume: number): void {
    this.musicVolume = Phaser.Math.Clamp(volume, 0, 1);

    if (this.music) {
      this.music.setVolume(this.musicVolume);
    }
  }

  // Включение и выключение звука
  setMuted(muted: boolean): void {
    this.muted = muted;

    if (this.scene) {
      this.scene.sound.setMute(muted);
    }
  }

  // Удаление звуков
  destroy(): void {
    this.stopMusic();

    this.sounds.forEach(sound => sound.destroy());
    this.sounds.clear();
  }
}

