import { ComponentFixture, TestBed } from '@angular/core/testing';

import { SrMakesFluff } from './sr-makes-fluff';

describe('SrMakesFluff', () => {
  let component: SrMakesFluff;
  let fixture: ComponentFixture<SrMakesFluff>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [SrMakesFluff],
    }).compileComponents();

    fixture = TestBed.createComponent(SrMakesFluff);
    component = fixture.componentInstance;
    await fixture.whenStable();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
