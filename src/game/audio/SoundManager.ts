
import Phaser from 'phaser';

export class SoundManager {
  private scene: Phaser.Scene;

  private sounds: Map<string, Phaser.Sound.BaseSound> = new Map();

  private music: Phaser.Sound.BaseSound | null = null;

  private sfxVolume: number = 0.7;
  private musicVolume: number = 0.4;
  private muted: boolean = false;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  // Play sound effects
  play(name: string): void {
    if (this.muted) return;

    let sound = this.sounds.get(name);

    if (!sound) {
      sound = this.scene.sound.add(name, {
        volume: this.sfxVolume
      });

      this.sounds.set(name, sound);
    }

    sound.play();
  }

  // Play background music
  playMusic(name: string): void {
    if (this.music) {
      this.music.stop();
      this.music.destroy();
    }

    this.music = this.scene.sound.add(name, {
      loop: true,
      volume: this.muted ? 0 : this.musicVolume
    });

    this.music.play();
  }

  // Stop background music
  stopMusic(): void {
    if (this.music) {
      this.music.stop();
    }
  }

  // Set sound effects volume
  setSfxVolume(volume: number): void {
    this.sfxVolume = Phaser.Math.Clamp(volume, 0, 1);

    this.sounds.forEach(sound => {
      sound.setVolume(this.sfxVolume);
    });
  }

  // Set music volume
  setMusicVolume(volume: number): void {
    this.musicVolume = Phaser.Math.Clamp(volume, 0, 1);

    if (this.music) {
      this.music.setVolume(this.muted ? 0 : this.musicVolume);
    }
  }

  // Enable or disable all sounds
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.scene.sound.setMute(muted);
  }

  // Clean up sounds
  destroy(): void {
    this.sounds.forEach(sound => sound.destroy());
    this.sounds.clear();

    if (this.music) {
      this.music.stop();
      this.music.destroy();
      this.music = null;
    }
  }
}
