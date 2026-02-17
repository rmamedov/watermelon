export class ParticleSystem {
  constructor(maxParticles = 220) {
    this.maxParticles = maxParticles;
    this.particles = [];
    this.spawnAccumulator = 0;
  }

  update(wind, dt, width, height) {
    const normalizedWind = wind > 0.08 ? wind : 0;
    const spawnRate = normalizedWind * 170;
    this.spawnAccumulator += spawnRate * dt;

    while (this.spawnAccumulator >= 1) {
      this.spawnAccumulator -= 1;
      this.spawn(width, height, normalizedWind);
    }

    for (let i = this.particles.length - 1; i >= 0; i -= 1) {
      const p = this.particles[i];
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += p.gravity * dt;

      if (p.life <= 0 || p.x > width + 40 || p.y < -30 || p.y > height + 40) {
        this.particles.splice(i, 1);
      }
    }
  }

  spawn(width, height, wind) {
    if (this.particles.length >= this.maxParticles) {
      this.particles.shift();
    }

    const speed = 150 + wind * 420 + Math.random() * 80;
    const isLeaf = Math.random() < wind * 0.2;

    this.particles.push({
      x: -30 - Math.random() * 25,
      y: height * (0.18 + Math.random() * 0.56),
      vx: speed,
      vy: (Math.random() - 0.5) * 70,
      gravity: isLeaf ? 30 + Math.random() * 40 : 0,
      life: 0.9 + Math.random() * 1.3,
      length: 8 + Math.random() * 20,
      alpha: 0.25 + wind * 0.45,
      angle: Math.random() * Math.PI,
      spin: (Math.random() - 0.5) * 5,
      isLeaf,
    });
  }

  draw(ctx) {
    for (let i = 0; i < this.particles.length; i += 1) {
      const p = this.particles[i];
      if (p.isLeaf) {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.fillStyle = `rgba(255, 27, 45, ${(p.alpha * 0.8).toFixed(3)})`;
        ctx.strokeStyle = `rgba(255, 231, 231, ${(p.alpha * 0.18).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.length * 0.35, p.length * 0.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
        p.angle += p.spin * 0.02;
      } else {
        ctx.strokeStyle = `rgba(255, 27, 45, ${(p.alpha * 0.7).toFixed(3)})`;
        ctx.lineWidth = 1.45;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.length, p.y + p.length * 0.1);
        ctx.stroke();

        ctx.strokeStyle = `rgba(255, 231, 231, ${(p.alpha * 0.1).toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.length * 0.7, p.y + p.length * 0.08);
        ctx.stroke();
      }
    }
  }
}
