from numpy import sqrt
import scipy.integrate as integrate
import numpy


class Lento:
    def __init__(self, sxalku=0, syalku=0, vxalku=7, vyalku=5):
        self.steps = 20
        self.Time = 4.5
        self.D = 0.4
        self.g = 9.81
        self.m = 80
        self.sxalku = sxalku
        self.syalku = syalku
        self.vxalku = vxalku
        self.vyalku = vyalku

        self.t = numpy.zeros(self.steps)
        self.sx = numpy.zeros(self.steps)
        self.sy = numpy.zeros(self.steps)
        self.vx = numpy.zeros(self.steps)
        self.vy = numpy.zeros(self.steps)
        self.sx[0] = sxalku
        self.sy[0] = syalku
        self.vx[0] = vxalku
        self.vy[0] = vyalku

    @property
    def A(self):
        return self.D / self.m

    def f(self, u, time):
        vx, vy, sx, sy = u
        dvx = -sqrt(vx**2 + vy**2) * vx * self.A
        dvy = -self.g - sqrt(vy**2 + vx**2) * vy * self.A
        return [dvx, dvy, vx, vy]

    def ratkaise(self, sxalku=None, syalku=None, vxalku=None, vyalku=None):
        if sxalku is None:
            sxalku = self.sxalku
        if syalku is None:
            syalku = self.syalku
        if vxalku is None:
            vxalku = self.vxalku
        if vyalku is None:
            vyalku = self.vyalku
        tt = numpy.linspace(0, self.Time, num=self.steps, endpoint=False)
        u = integrate.odeint(self.f, [vxalku, vyalku, sxalku, syalku], tt)
        self.vx, self.vy, self.sx, self.sy = u.T
        return u
